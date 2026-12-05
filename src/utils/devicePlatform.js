export function detectDevicePlatform() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { os: 'desktop', isMobile: false, label: 'Desktop' };
  }

  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouch = navigator.maxTouchPoints || 0;

  const isAndroid = /Android/i.test(ua);
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (platform === 'MacIntel' && maxTouch > 1);
  const isMac = !isIOS && /Mac/i.test(platform);
  const isMobile = isAndroid || isIOS || window.innerWidth < 768;

  if (isAndroid) {
    return { os: 'android', isMobile: true, label: 'Android Material UI' };
  }
  if (isIOS) {
    return { os: 'ios', isMobile: true, label: 'iOS Cupertino UI' };
  }
  if (isMac) {
    return { os: 'mac', isMobile: false, label: 'macOS Glass UI' };
  }
  return { os: 'windows', isMobile, label: isMobile ? 'Mobile Web UI' : 'Desktop Workspace' };
}
