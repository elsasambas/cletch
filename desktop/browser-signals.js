'use strict';

async function signals() {
  const values = {
    'User agent': navigator.userAgent, Platform: navigator.platform, Languages: navigator.languages.join(', '),
    Timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, 'Logical CPUs': navigator.hardwareConcurrency,
    'Device memory': navigator.deviceMemory === undefined ? 'Unavailable' : navigator.deviceMemory + ' GB',
    'Viewport': innerWidth + ' × ' + innerHeight, 'Screen': screen.width + ' × ' + screen.height,
    'Color depth': screen.colorDepth, 'Pixel ratio': devicePixelRatio, 'Touch points': navigator.maxTouchPoints,
    WebDriver: navigator.webdriver, 'Do Not Track': navigator.doNotTrack ?? 'Unset',
    WebRTC: typeof RTCPeerConnection === 'function' ? 'API available; no ICE or STUN probe sent' : 'Unavailable',
  };
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const extension = gl?.getExtension('WEBGL_debug_renderer_info');
    values['WebGL renderer'] = extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : 'Hidden or unavailable';
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#256878';
    ctx.fillRect(2, 4, 180, 28);
    ctx.font = '18px serif';
    ctx.fillStyle = 'white';
    ctx.fillText('cletch browser sample', 9, 26);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canvas.toDataURL()));
    values['Canvas sample'] = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    values['Canvas sample'] = 'Unavailable';
  }
  document.getElementById('report').textContent = Object.entries(values).map(([name, value]) => `${name}  ${value}`).join('\n');
  try {
    await fetch('report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) });
  } catch {
    document.getElementById('report').textContent += '\n\nThe local cletch session is closed.';
  }
}
void signals();
setInterval(() => { if (!document.hidden) void signals(); }, 30000);
