param([string]$Flows='false', [string]$Peer='none')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
function Find-Path([string]$IPAddress) {
    try {
        $row = Find-NetRoute -RemoteIPAddress $IPAddress | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_NetRoute' } | Select-Object -First 1
        return @{ interface = [string]$row.InterfaceAlias; gateway = [string]$row.NextHop }
    } catch { return @{} }
}
$counters = @(Get-NetAdapterStatistics | ForEach-Object { @{ name = $_.Name; rx = $_.ReceivedBytes; tx = $_.SentBytes } })
$route = @{}
try {
    $default = Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1
    if ($default) { $route = @{ interface = $default.InterfaceAlias; gateway = $default.NextHop } }
} catch {}
$peerRoute = if ($Peer -ne 'none') { Find-Path $Peer } else { @{} }
$peers = @()
$unavailable = $false
if ($Flows -eq 'true') {
    try {
        $peers = @(Get-NetTCPConnection -State Established | Where-Object { $_.RemoteAddress -notmatch '^(127\.|::1$)' } |
            ForEach-Object { if ($_.RemoteAddress -match ':') { "[{0}]:{1}" -f $_.RemoteAddress,$_.RemotePort } else { "{0}:{1}" -f $_.RemoteAddress,$_.RemotePort } } |
            Group-Object | Sort-Object Count -Descending | Select-Object -First 12 |
            ForEach-Object { @{ remote = $_.Name; count = $_.Count } })
    } catch { $unavailable = $true }
}
@{ counters = $counters; route = $route; peerRoute = $peerRoute; peers = $peers; flowsUnavailable = $unavailable } | ConvertTo-Json -Depth 4 -Compress
