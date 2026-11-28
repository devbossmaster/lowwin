const sessionChangeKey = 'lowwin.staff-session-change';

export function announceStaffSessionChange() {
  try {
    // Only an invalidation signal is shared across tabs.
    window.localStorage.setItem(sessionChangeKey, crypto.randomUUID());
  } catch {
    // A browser can disable storage. The server still checks every request.
  }
}

export function watchStaffSession(onChange: () => void) {
  const changed = (event: StorageEvent) => {
    if (event.key === sessionChangeKey) onChange();
  };
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted) onChange();
  };
  window.addEventListener('storage', changed);
  window.addEventListener('pageshow', restored);
  return () => {
    window.removeEventListener('storage', changed);
    window.removeEventListener('pageshow', restored);
  };
}
