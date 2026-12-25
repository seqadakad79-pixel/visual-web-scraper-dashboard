<?php
// Visual Web Scraper live backend: fetch proxy only (extraction stays in dashboard).
// SSRF-protected, rate-limited, no login/paywall bypass. Deploy folder: htdocs/scraper-api/
declare(strict_types=1);
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');
header('X-Content-Type-Options: nosniff');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }
$action = $_GET['action'] ?? 'health';
if ($action === 'health') { header('Content-Type: application/json'); echo json_encode(['ok'=>true,'service'=>'scraper-api','version'=>'1.0.0']); exit; }
if ($action !== 'fetch') { http_response_code(404); header('Content-Type: application/json'); echo json_encode(['error'=>'unknown action']); exit; }

// Rate limit: 600 fetches/hour/IP (file counter in temp dir)
$ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
$rlFile = sys_get_temp_dir() . '/scraper_rl_' . hash('sha256', $ip) . '.json';
$now = time(); $rec = ['start'=>$now,'count'=>0];
if (is_file($rlFile)) { $d = json_decode((string)@file_get_contents($rlFile), true); if (is_array($d)) $rec = $d; }
if ($now - (int)$rec['start'] >= 3600) $rec = ['start'=>$now,'count'=>0];
$rec['count'] = (int)$rec['count'] + 1;
@file_put_contents($rlFile, json_encode($rec), LOCK_EX);
if ($rec['count'] > 600) { http_response_code(429); header('Content-Type: application/json'); echo json_encode(['error'=>'rate limit exceeded']); exit; }

function fail(int $code, string $msg): void { http_response_code($code); header('Content-Type: application/json'); echo json_encode(['error'=>$msg]); exit; }
function validate_url(string $url): string {
    $p = parse_url($url);
    if (!$p || !in_array(strtolower($p['scheme'] ?? ''), ['http','https'], true) || empty($p['host'])) fail(400, 'invalid url');
    if (isset($p['user']) || isset($p['pass'])) fail(400, 'credentials in url not allowed');
    $host = strtolower(trim($p['host'], '[]'));
    if ($host === 'localhost' || str_ends_with($host, '.local') || str_ends_with($host, '.internal')) fail(400, 'blocked host');
    $ips = [];
    if (filter_var($host, FILTER_VALIDATE_IP)) $ips[] = $host;
    else {
        $records = @dns_get_record($host, DNS_A + DNS_AAAA);
        if (is_array($records)) foreach ($records as $r) { if (!empty($r['ip'])) $ips[] = $r['ip']; if (!empty($r['ipv6'])) $ips[] = $r['ipv6']; }
        if (!$ips) { $ip = gethostbyname($host); if ($ip !== $host) $ips[] = $ip; }
    }
    if (!$ips) fail(502, 'dns lookup failed');
    foreach ($ips as $ip) {
        // Reject private, reserved, loopback, link-local (SSRF protection)
        if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) fail(400, 'blocked non-public address');
    }
    return $url;
}

$url = validate_url((string)($_GET['url'] ?? ''));
for ($hop = 0; $hop <= 5; $hop++) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_TIMEOUT => 20, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_MAXREDIRS => 0,
        CURLOPT_USERAGENT => 'VisualWebScraper/1.0 (+https://seqadakad79-pixel.github.io/visual-web-scraper-dashboard/)',
        CURLOPT_HTTPHEADER => ['Accept: text/html,application/xhtml+xml,text/plain,application/xml,application/json;q=0.9,*/*;q=0.5'],
        CURLOPT_ENCODING => '',
    ]);
    $raw = curl_exec($ch);
    if ($raw === false) { $e = curl_error($ch); curl_close($ch); fail(502, 'fetch failed: ' . $e); }
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $headerSize = (int)curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    $ctype = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    curl_close($ch);
    $headers = substr((string)$raw, 0, $headerSize);
    $body = substr((string)$raw, $headerSize);
    if (in_array($status, [301,302,303,307,308], true)) {
        if (!preg_match('/^Location:\s*(\S+)/mi', $headers, $m)) fail(502, 'redirect without location');
        $loc = trim($m[1]);
        if (!preg_match('#^https?://#i', $loc)) {
            $base = parse_url($url);
            $loc = $base['scheme'] . '://' . $base['host'] . (isset($base['port']) ? ':' . $base['port'] : '') . (str_starts_with($loc, '/') ? $loc : '/' . $loc);
        }
        $url = validate_url($loc); continue;
    }
    if ($status < 200 || $status >= 300) fail(502, 'upstream HTTP ' . $status);
    if (strlen($body) > 4 * 1024 * 1024) fail(502, 'response too large');
    if ($ctype && !preg_match('#(text/|application/(xhtml\+xml|xml|json|javascript))#i', $ctype)) fail(415, 'unsupported content type');
    header('Content-Type: ' . ($ctype ?: 'text/html; charset=utf-8'));
    header('X-Scraper-Final-Url: ' . $url);
    echo $body; exit;
}
fail(502, 'too many redirects');
