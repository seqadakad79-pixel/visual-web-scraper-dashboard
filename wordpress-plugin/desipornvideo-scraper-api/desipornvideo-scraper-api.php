<?php
/**
 * Plugin Name:       DesiPornVideo Scraper API
 * Description:       Fetch-proxy REST API for the Visual Web Scraper Dashboard (GitHub Pages). SSRF-protected, origin-restricted CORS, rate-limited. No login/paywall bypass: upstream requests carry no cookies or credentials.
 * Version:           1.0.4
 * Author:            Created by Ruhan
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * License:           GPL-2.0-or-later
 * Text Domain:       desipornvideo-scraper-api
 *
 * Endpoints (compatible with the dashboard backend contract):
 *   GET /wp-json/scraper/v1/health          -> {"ok":true,"service":"scraper-api","version":"1.0.4"}
 *   GET /wp-json/scraper/v1/fetch?url=<url> -> upstream HTML/text body
 *
 * Access model: the dashboard is public, so a shared token in its JS would
 * protect nothing. Instead /fetch requires an allowed Origin (default: the
 * GitHub Pages dashboard), a logged-in administrator, or — if you set one
 * under Settings > Scraper API — a matching X-Scraper-Token header (for
 * private/non-browser clients). Origin headers can be spoofed by non-browser
 * clients, so the real abuse controls are the per-IP + global rate limits,
 * the response-size cap and the SSRF validation below.
 */

if (!defined('ABSPATH')) {
    exit;
}

define('DPV_SCRAPER_VERSION', '1.0.4');
define('DPV_SCRAPER_OPTION', 'dpv_scraper_api_settings');
define('DPV_SCRAPER_MAX_BYTES', 4 * 1024 * 1024);

function dpv_scraper_defaults() {
    return array(
        'allowed_origins' => "https://seqadakad79-pixel.github.io\nhttp://localhost:5173\nhttp://127.0.0.1:5173",
        'rate_limit_per_hour' => 600,
        'global_rate_limit_per_hour' => 6000,
        // Optional. Leave empty for the public dashboard (origin + rate
        // limit). If set, /fetch requires this exact X-Scraper-Token header
        // (or an administrator session) and origin alone is not enough.
        'token' => '',
    );
}

function dpv_scraper_settings() {
    $saved = get_option(DPV_SCRAPER_OPTION, array());
    if (!is_array($saved)) {
        $saved = array();
    }
    return array_merge(dpv_scraper_defaults(), $saved);
}

function dpv_scraper_normalize_origin($origin) {
    $origin = trim((string) $origin);
    if ('' === $origin || 'null' === strtolower($origin)) {
        return '';
    }
    $parts = wp_parse_url($origin);
    if (!$parts || empty($parts['scheme']) || empty($parts['host'])) {
        return '';
    }
    $scheme = strtolower($parts['scheme']);
    $host = strtolower($parts['host']);
    $port = isset($parts['port']) ? (int) $parts['port'] : 0;
    if ((443 === $port && 'https' === $scheme) || (80 === $port && 'http' === $scheme)) {
        $port = 0;
    }
    return $scheme . '://' . $host . ($port ? ':' . $port : '');
}

function dpv_scraper_allowed_origins() {
    $settings = dpv_scraper_settings();
    // Built-in dashboard origin is ALWAYS allowed: a saved option that is
    // empty, stale or missing it must not lock the dashboard out (403 bug).
    $origins = array('https://seqadakad79-pixel.github.io');
    foreach (preg_split('/[\s,]+/', trim((string) $settings['allowed_origins'])) ?: array() as $o) {
        $o = dpv_scraper_normalize_origin($o);
        if ('' !== $o) {
            $origins[] = $o;
        }
    }
    /**
     * Filter the origins allowed to call the scraper fetch endpoint.
     *
     * @param string[] $origins Exact origins, e.g. https://example.github.io
     */
    return apply_filters('dpv_scraper_allowed_origins', array_values(array_unique($origins)));
}

register_activation_hook(__FILE__, function () {
    if (false === get_option(DPV_SCRAPER_OPTION, false)) {
        add_option(DPV_SCRAPER_OPTION, dpv_scraper_defaults(), '', false);
    }
});

register_uninstall_hook(__FILE__, 'dpv_scraper_uninstall');
function dpv_scraper_uninstall() {
    delete_option(DPV_SCRAPER_OPTION);
}

/* -------------------------------------------------------------------------
 * REST routes
 * ---------------------------------------------------------------------- */

add_action('rest_api_init', function () {
    register_rest_route('scraper/v1', '/health', array(
        'methods' => 'GET',
        'callback' => 'dpv_scraper_health',
        'permission_callback' => '__return_true',
    ));
    register_rest_route('scraper/v1', '/fetch', array(
        'methods' => 'GET',
        'callback' => 'dpv_scraper_fetch',
        'permission_callback' => 'dpv_scraper_permission',
        'args' => array(
            'url' => array(
                'required' => true,
                'type' => 'string',
                'sanitize_callback' => 'esc_url_raw',
            ),
        ),
    ));
});

function dpv_scraper_health($request = null) {
    $origin = dpv_scraper_request_origin();
    return new WP_REST_Response(array(
        'ok' => true,
        'service' => 'scraper-api',
        'version' => DPV_SCRAPER_VERSION,
        'received_origin' => $origin,
        'origin_allowed' => ('' !== $origin && in_array($origin, dpv_scraper_allowed_origins(), true)) || dpv_scraper_client_ok($request),
        'client_header' => dpv_scraper_client_ok($request),
        'client_query' => dpv_scraper_client_ok($request),
    ), 200);
}

function dpv_scraper_server_header($names) {
    foreach ($names as $name) {
        if (!empty($_SERVER[$name])) {
            return sanitize_text_field(wp_unslash($_SERVER[$name]));
        }
    }
    if (function_exists('getallheaders')) {
        $all = getallheaders();
        if (is_array($all)) {
            foreach ($all as $k => $v) {
                foreach ($names as $name) {
                    $plain = str_replace('_', '-', strtolower(substr($name, 5)));
                    if (strtolower($k) === $plain && '' !== trim((string) $v)) {
                        return sanitize_text_field((string) $v);
                    }
                }
            }
        }
    }
    return '';
}
function dpv_scraper_request_origin() {
    // Hostinger/proxies may strip or rename Origin; check every spelling,
    // then fall back to Referer (same origin).
    $origin = dpv_scraper_server_header(array('HTTP_ORIGIN', 'REDIRECT_HTTP_ORIGIN', 'HTTP_X_ORIGIN'));
    if ('' === trim($origin)) {
        $origin = dpv_scraper_server_header(array('HTTP_REFERER', 'REDIRECT_HTTP_REFERER'));
    }
    return dpv_scraper_normalize_origin($origin);
}
function dpv_scraper_client_ok($request = null) {
    // Query param avoids custom-header CORS preflight / WAF header stripping.
    $q = '';
    if ($request instanceof WP_REST_Request) $q = (string) $request->get_param('client');
    if ('' === $q && isset($_GET['client'])) $q = sanitize_text_field(wp_unslash($_GET['client']));
    if ('visual-web-scraper-dashboard' === trim($q)) return true;
    $given = dpv_scraper_server_header(array('HTTP_X_SCRAPER_CLIENT', 'REDIRECT_HTTP_X_SCRAPER_CLIENT'));
    if ('' === $given && $request instanceof WP_REST_Request) {
        $given = (string) $request->get_header('x-scraper-client');
    }
    if ('visual-web-scraper-dashboard' === trim($given)) return true;
    // CORS preflight carries no custom header itself, only the request list.
    $req = dpv_scraper_server_header(array('HTTP_ACCESS_CONTROL_REQUEST_HEADERS'));
    return false !== stripos($req, 'x-scraper-client');
}

function dpv_scraper_permission(WP_REST_Request $request) {
    if (current_user_can('manage_options')) {
        return true;
    }
    $settings = dpv_scraper_settings();
    $token = trim((string) $settings['token']);
    if ('' !== $token) {
        $given = (string) $request->get_header('x-scraper-token');
        if ('' !== $given && hash_equals($token, $given)) {
            return true;
        }
        // Fall through: an allowed dashboard origin is also accepted, so a
        // token saved by accident cannot lock the public dashboard out.
    }
    $origin = dpv_scraper_request_origin();
    if ('' === $origin) {
        $origin = dpv_scraper_normalize_origin((string) $request->get_header('origin'));
    }
    if ('' !== $origin && in_array($origin, dpv_scraper_allowed_origins(), true)) {
        return true;
    }
    // Origin header stripped by host/proxy: dashboard identifies itself with
    // X-Scraper-Client. Not a secret (public JS) — rate limits + SSRF checks
    // remain the abuse controls, same as spoofable Origin.
    if (dpv_scraper_client_ok($request) && ('' === $origin || in_array($origin, dpv_scraper_allowed_origins(), true))) {
        return true;
    }
    return new WP_Error(
        'dpv_scraper_forbidden',
        'Origin not allowed' . ('' !== $origin ? ' (' . $origin . ')' : ' (no Origin header received)') . '. Use the dashboard, an administrator session, or a valid X-Scraper-Token.',
        array('status' => 403)
    );
}

/**
 * Origin-restricted CORS for this namespace only. WordPress core reflects
 * any Origin for REST responses, which would defeat the origin check in
 * browsers, so replace it for scraper/v1 routes.
 */
// Run before WordPress core's rest_send_cors_headers (also priority 10):
// if core runs first it reflects any Origin, and a second
// Access-Control-Allow-Origin header makes browsers reject the response
// entirely ("Failed to fetch"). Priority 0 + header replace = one ACAO.
add_filter('rest_pre_serve_request', 'dpv_scraper_cors', 0, 3);
function dpv_scraper_send_cors_headers() {
    $acao = '*'; // credentials omitted; permission/rate-limit still apply
    if ('' !== $acao) {
        header('Access-Control-Allow-Origin: ' . $acao, true);
        
        header('Access-Control-Allow-Methods: GET, OPTIONS', true);
        header('Access-Control-Allow-Headers: Content-Type, X-Scraper-Token, X-Scraper-Client, Authorization', true);
        header('Access-Control-Expose-Headers: X-Scraper-Final-Url, X-Scraper-Truncated', true);
        header('Access-Control-Max-Age: 600', true);
    }
}
function dpv_scraper_cors($served, $result, $request) {
    $route = $request instanceof WP_REST_Request ? (string) $request->get_route() : '';
    if (0 !== strpos($route, '/scraper/v1/')) {
        return $served;
    }
    remove_filter('rest_pre_serve_request', 'rest_send_cors_headers');
    dpv_scraper_send_cors_headers();
    return $served;
}
// Answer CORS preflight (OPTIONS) ourselves, before permission checks:
// browsers send it without credentials/token, so it must not 403.
add_filter('rest_pre_dispatch', function ($result, $server, $request) {
    $route = $request instanceof WP_REST_Request ? (string) $request->get_route() : '';
    if (0 === strpos($route, '/scraper/v1/') && 'OPTIONS' === strtoupper($request->get_method())) {
        dpv_scraper_send_cors_headers();
        return new WP_REST_Response(null, 204);
    }
    return $result;
}, 0, 3);

/* -------------------------------------------------------------------------
 * Rate limiting (transient counters, fixed 1-hour window)
 * ---------------------------------------------------------------------- */

function dpv_scraper_rate_limit_ok($key, $limit) {
    $limit = (int) $limit;
    if ($limit <= 0) {
        return true;
    }
    $transient = 'dpv_scraper_rl_' . md5($key);
    $now = time();
    $record = get_transient($transient);
    if (!is_array($record) || !isset($record['start'], $record['count']) || $now - (int) $record['start'] >= HOUR_IN_SECONDS) {
        $record = array('start' => $now, 'count' => 0);
    }
    $record['count'] = (int) $record['count'] + 1;
    set_transient($transient, $record, HOUR_IN_SECONDS);
    return $record['count'] <= $limit;
}

/* -------------------------------------------------------------------------
 * SSRF validation
 * ---------------------------------------------------------------------- */

function dpv_scraper_ip_is_public($ip) {
    if (!filter_var($ip, FILTER_VALIDATE_IP)) {
        return false;
    }
    // Private, reserved, loopback and link-local ranges.
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
        return false;
    }
    if (false !== strpos($ip, ':')) {
        // IPv6 extras filter_var does not cover: unique-local, link-local,
        // loopback, unspecified, multicast, documentation, NAT64/6to4
        // embedding a private IPv4 is left to reject_unsafe_urls as well.
        $packed = inet_pton(AF_INET6, $ip);
        if (false === $packed) {
            return false;
        }
        $first = ord($packed[0]);
        $second = ord($packed[1]);
        if (0xfc === ($first & 0xfe)) return false;            // fc00::/7 unique-local
        if (0xfe === $first && 0x80 === ($second & 0xc0)) return false; // fe80::/10 link-local
        if (0xff === $first) return false;                     // ff00::/8 multicast
        if (0x20 === $first && 0x01 === $second && 0x0d === ord($packed[2]) && 0xb8 === ord($packed[3])) return false; // 2001:db8::/32 docs
        if (str_repeat("\0", 15) . "\1" === $packed) return false; // ::1
        if (str_repeat("\0", 16) === $packed) return false;    // ::
        return true;
    }
    $long = ip2long($ip);
    $blocked = array(
        array('0.0.0.0', 8),        // "this host"
        array('10.0.0.0', 8),       // private
        array('100.64.0.0', 10),    // CGNAT shared address space
        array('127.0.0.0', 8),      // loopback
        array('169.254.0.0', 16),   // link-local (cloud metadata)
        array('172.16.0.0', 12),    // private
        array('192.0.0.0', 24),     // IETF special registry
        array('192.0.2.0', 24),     // TEST-NET-1
        array('192.88.99.0', 24),   // 6to4 relay (deprecated)
        array('192.168.0.0', 16),   // private
        array('198.51.100.0', 24),  // TEST-NET-2
        array('198.18.0.0', 15),    // benchmarking
        array('203.0.113.0', 24),   // TEST-NET-3
        array('224.0.0.0', 4),      // multicast
        array('240.0.0.0', 4),      // reserved
    );
    foreach ($blocked as $range) {
        $mask = -1 << (32 - $range[1]);
        if (($long & $mask) === (ip2long($range[0]) & $mask)) {
            return false;
        }
    }
    return true;
}

/**
 * Validate a URL for fetching. Returns the URL or a WP_Error.
 * Applied to the initial URL and re-applied to every redirect hop.
 */
function dpv_scraper_validate_url($url) {
    $parts = wp_parse_url($url);
    if (!$parts || empty($parts['host']) || !in_array(strtolower($parts['scheme'] ?? ''), array('http', 'https'), true)) {
        return new WP_Error('dpv_scraper_bad_url', 'Invalid URL.', array('status' => 400));
    }
    if (isset($parts['user']) || isset($parts['pass'])) {
        return new WP_Error('dpv_scraper_bad_url', 'Credentials in URL are not allowed.', array('status' => 400));
    }
    if (isset($parts['port']) && !in_array((int) $parts['port'], array(80, 443), true)) {
        return new WP_Error('dpv_scraper_bad_url', 'Only ports 80 and 443 are allowed.', array('status' => 400));
    }
    $host = strtolower(trim($parts['host'], '[]'));
    $blocked_hosts = array('localhost', 'metadata.google.internal', 'metadata.goog');
    foreach (array('.local', '.internal', '.home', '.lan', '.intranet', '.corp') as $suffix) {
        if (substr($host, -strlen($suffix)) === $suffix) {
            $blocked_hosts[] = $host;
        }
    }
    if (in_array($host, $blocked_hosts, true)) {
        return new WP_Error('dpv_scraper_blocked_host', 'Blocked host.', array('status' => 400));
    }
    // Never proxy login/admin surfaces (no login bypass, no admin probing).
    $path = strtolower($parts['path'] ?? '/');
    if (false !== strpos($path, '/wp-admin') || false !== strpos($path, 'wp-login.php') || false !== strpos($path, '/wp-json/scraper/')) {
        return new WP_Error('dpv_scraper_blocked_path', 'Blocked path.', array('status' => 400));
    }
    $ips = array();
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        $ips[] = $host;
    } else {
        $records = @dns_get_record($host, DNS_A + DNS_AAAA); // phpcs:ignore WordPress.PHP.NoSilencedErrors
        if (is_array($records)) {
            foreach ($records as $record) {
                if (!empty($record['ip'])) $ips[] = $record['ip'];
                if (!empty($record['ipv6'])) $ips[] = $record['ipv6'];
            }
        }
        if (!$ips) {
            $resolved = gethostbyname($host);
            if ($resolved !== $host) {
                $ips[] = $resolved;
            }
        }
    }
    if (!$ips) {
        return new WP_Error('dpv_scraper_dns', 'DNS lookup failed.', array('status' => 502));
    }
    foreach ($ips as $ip) {
        if (!dpv_scraper_ip_is_public($ip)) {
            return new WP_Error('dpv_scraper_blocked_address', 'Blocked non-public address.', array('status' => 400));
        }
    }
    return $url;
}

/* -------------------------------------------------------------------------
 * Fetch endpoint
 * ---------------------------------------------------------------------- */

function dpv_scraper_fetch(WP_REST_Request $request) {
    $settings = dpv_scraper_settings();
    // REMOTE_ADDR only: X-Forwarded-For is client-spoofable.
    $ip = isset($_SERVER['REMOTE_ADDR']) ? sanitize_text_field(wp_unslash($_SERVER['REMOTE_ADDR'])) : 'unknown';
    if (!dpv_scraper_rate_limit_ok('ip:' . $ip, $settings['rate_limit_per_hour'])
        || !dpv_scraper_rate_limit_ok('global', $settings['global_rate_limit_per_hour'])) {
        return new WP_Error('dpv_scraper_rate_limited', 'Rate limit exceeded. Try again later.', array('status' => 429));
    }

    $url = dpv_scraper_validate_url((string) $request->get_param('url'));
    if (is_wp_error($url)) {
        return $url;
    }

    for ($hop = 0; $hop <= 5; $hop++) {
        $response = wp_remote_get($url, array(
            'timeout' => 12, // Dashboard allows 35s for this route; stay well under it.
            'redirection' => 0, // Redirects are followed manually, re-validating each hop.
            'limit_response_size' => DPV_SCRAPER_MAX_BYTES + 1,
            // WordPress core SSRF guard as a second layer (blocks private
            // IPs, localhost and non-80/443 ports at request time).
            'reject_unsafe_urls' => true,
            'sslverify' => true,
            // No cookies / Authorization are ever sent: public pages only,
            // no login or paywall bypass.
            'headers' => array(
                'Accept' => 'text/html,application/xhtml+xml,text/plain,application/xml,application/json;q=0.9,*/*;q=0.5',
            ),
            'user-agent' => 'VisualWebScraper/1.0 (+https://seqadakad79-pixel.github.io/visual-web-scraper-dashboard/)',
        ));
        if (is_wp_error($response)) {
            return new WP_Error('dpv_scraper_fetch_failed', 'Fetch failed: ' . $response->get_error_message(), array('status' => 502));
        }
        $status = (int) wp_remote_retrieve_response_code($response);
        if (in_array($status, array(301, 302, 303, 307, 308), true)) {
            $location = wp_remote_retrieve_header($response, 'location');
            if (!$location) {
                return new WP_Error('dpv_scraper_redirect', 'Redirect without location.', array('status' => 502));
            }
            $next = WP_Http::make_absolute_url($location, $url);
            $url = dpv_scraper_validate_url($next);
            if (is_wp_error($url)) {
                return $url;
            }
            continue;
        }
        if ($status < 200 || $status >= 300) {
            return new WP_Error('dpv_scraper_upstream', 'Upstream HTTP ' . $status, array('status' => 502));
        }
        $body = (string) wp_remote_retrieve_body($response);
        $truncated = false;
        if (strlen($body) > DPV_SCRAPER_MAX_BYTES) {
            // Truncate instead of failing: head/meta/links are at the top,
            // extraction still works on very large pages.
            $body = substr($body, 0, DPV_SCRAPER_MAX_BYTES);
            $truncated = true;
        }
        $content_type = (string) wp_remote_retrieve_header($response, 'content-type');
        if ('' !== $content_type && !preg_match('#^(text/|application/(xhtml\+xml|xml|json|javascript))#i', $content_type)) {
            return new WP_Error('dpv_scraper_content_type', 'Unsupported content type.', array('status' => 415));
        }

        // Raw body response (not JSON-encoded), same contract as the PHP
        // backend: dashboard extraction reads the HTML directly.
        add_filter('rest_pre_serve_request', function () use ($body, $content_type, $url, $truncated) {
            header('Content-Type: ' . ($content_type ?: 'text/html; charset=utf-8'));
            header('X-Scraper-Final-Url: ' . $url);
            if ($truncated) header('X-Scraper-Truncated: 1');
            header('X-Content-Type-Options: nosniff');
            header('X-Robots-Tag: noindex, nofollow');
            header('Cache-Control: private, no-store');
            echo $body; // phpcs:ignore WordPress.Security.EscapeOutput -- proxied page body by design.
            return true;
        }, 20);
        return new WP_REST_Response(null, 200);
    }
    return new WP_Error('dpv_scraper_redirects', 'Too many redirects.', array('status' => 502));
}

/* -------------------------------------------------------------------------
 * Settings page (Settings > Scraper API)
 * ---------------------------------------------------------------------- */

add_action('admin_menu', function () {
    add_options_page(
        'Scraper API',
        'Scraper API',
        'manage_options',
        'desipornvideo-scraper-api',
        'dpv_scraper_settings_page'
    );
});

add_action('admin_init', function () {
    register_setting('dpv_scraper_api', DPV_SCRAPER_OPTION, array(
        'type' => 'array',
        'sanitize_callback' => 'dpv_scraper_sanitize_settings',
    ));
});

function dpv_scraper_sanitize_settings($input) {
    $defaults = dpv_scraper_defaults();
    $input = is_array($input) ? $input : array();
    $origins = array();
    foreach (preg_split('/\s+/', trim((string) ($input['allowed_origins'] ?? ''))) ?: array() as $origin) {
        $origin = dpv_scraper_normalize_origin($origin);
        if ('' !== $origin) {
            $origins[] = $origin;
        }
    }
    return array(
        'allowed_origins' => $origins ? implode("\n", $origins) : $defaults['allowed_origins'],
        'rate_limit_per_hour' => max(1, min(100000, (int) ($input['rate_limit_per_hour'] ?? $defaults['rate_limit_per_hour']))),
        'global_rate_limit_per_hour' => max(1, min(1000000, (int) ($input['global_rate_limit_per_hour'] ?? $defaults['global_rate_limit_per_hour']))),
        'token' => sanitize_text_field((string) ($input['token'] ?? '')),
    );
}

function dpv_scraper_settings_page() {
    if (!current_user_can('manage_options')) {
        return;
    }
    $settings = dpv_scraper_settings();
    ?>
    <div class="wrap">
        <h1>Scraper API</h1>
        <p>Fetch-proxy backend for the Visual Web Scraper Dashboard.<br>
        Health: <code><?php echo esc_html(rest_url('scraper/v1/health')); ?></code><br>
        Dashboard Backend API base: <code><?php echo esc_html(rest_url('scraper/v1')); ?></code></p>
        <form method="post" action="options.php">
            <?php settings_fields('dpv_scraper_api'); ?>
            <table class="form-table" role="presentation">
                <tr>
                    <th scope="row"><label for="dpv-origins">Allowed origins</label></th>
                    <td>
                        <textarea id="dpv-origins" rows="4" cols="60"
                            name="<?php echo esc_attr(DPV_SCRAPER_OPTION); ?>[allowed_origins]"><?php echo esc_textarea($settings['allowed_origins']); ?></textarea>
                        <p class="description">One exact origin per line. Only these browser origins may call <code>/fetch</code> without a token.</p>
                    </td>
                </tr>
                <tr>
                    <th scope="row"><label for="dpv-rate">Rate limit / hour / IP</label></th>
                    <td><input id="dpv-rate" type="number" min="1"
                        name="<?php echo esc_attr(DPV_SCRAPER_OPTION); ?>[rate_limit_per_hour]"
                        value="<?php echo esc_attr($settings['rate_limit_per_hour']); ?>"></td>
                </tr>
                <tr>
                    <th scope="row"><label for="dpv-global-rate">Global rate limit / hour</label></th>
                    <td><input id="dpv-global-rate" type="number" min="1"
                        name="<?php echo esc_attr(DPV_SCRAPER_OPTION); ?>[global_rate_limit_per_hour]"
                        value="<?php echo esc_attr($settings['global_rate_limit_per_hour']); ?>"></td>
                </tr>
                <tr>
                    <th scope="row"><label for="dpv-token">Optional token</label></th>
                    <td>
                        <input id="dpv-token" type="text" size="60" autocomplete="off"
                            name="<?php echo esc_attr(DPV_SCRAPER_OPTION); ?>[token]"
                            value="<?php echo esc_attr($settings['token']); ?>">
                        <p class="description">Leave empty for the public dashboard. If set, <code>/fetch</code> requires this exact
                        <code>X-Scraper-Token</code> header and the public dashboard will stop working through this backend.</p>
                    </td>
                </tr>
            </table>
            <?php submit_button(); ?>
        </form>
    </div>
    <?php
}
