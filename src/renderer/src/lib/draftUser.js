export function getCurrentDraftUserId() {
  try {
    const raw = localStorage.getItem('eip_user');
    if (raw) {
      const u = JSON.parse(raw);
      if (u?.userId || u?.id || u?.email) return String(u.userId || u.id || u.email);
    }
    const uid = localStorage.getItem('activeUserId') || localStorage.getItem('userId');
    if (uid) return String(uid);
  } catch {}
  return '1';
}
