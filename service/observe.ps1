param([string]$Details = 'false')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$adapters = @(Get-NetAdapter -IncludeHidden -ErrorAction Stop | Where-Object Status -eq Up)
$aliases = @{}
foreach ($adapter in $adapters) {
    $aliases[[string]$adapter.InterfaceGuid] = [string]$adapter.Name
}
$system = @()
# The SYSTEM task normally sees all-user VPN profiles. Per-user RAS profiles may not be visible.
try { $system = @(Get-VpnConnection -AllUserConnection -ErrorAction Stop | Where-Object ConnectionStatus -eq Connected | ForEach-Object Name) } catch {}
$interfaces = @()
foreach ($adapter in $adapters) {
    $wireguard = $adapter.InterfaceDescription -match 'WireGuard'
    $tunnel = $wireguard -or $adapter.InterfaceDescription -match 'Wintun|TAP-Windows|OpenVPN|VPN|Tunnel|WAN Miniport|PPP' -or $system -contains $adapter.Name
    if ($tunnel) {
        $interfaces += @{
            id = [string]$adapter.InterfaceGuid; name = [string]$adapter.Name;
            wireguard = [bool]$wireguard; index = [string]$adapter.ifIndex
        }
    }
}
function Route([string]$IP) {
    try {
        $entry = Find-NetRoute -RemoteIPAddress $IP -ErrorAction Stop | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_NetRoute' } | Select-Object -First 1
        if ($null -ne $entry) {
            $device = $adapters | Where-Object ifIndex -eq $entry.InterfaceIndex | Select-Object -First 1
            if ($device) { return [string]$device.InterfaceGuid }
            return [string]$entry.InterfaceAlias
        }
    } catch {}
    return $null
}
$dns = @()
if ($Details -eq 'true') {
    $servers = @(Get-DnsClientServerAddress | Where-Object { $_.InterfaceIndex -in $adapters.ifIndex } | ForEach-Object ServerAddresses | Sort-Object -Unique)
    $dns = @($servers | ForEach-Object { @{ ip = $_; interface = Route $_ } })
}
@{
    interfaces = $interfaces; routeNames = $aliases;
    routes = @{ '4' = @((Route '1.1.1.1'), (Route '9.9.9.9')); '6' = @((Route '2606:4700:4700::1111'), (Route '2620:fe::fe')) };
    dns = $dns; system = $system; warning = ''
} | ConvertTo-Json -Depth 5 -Compress
