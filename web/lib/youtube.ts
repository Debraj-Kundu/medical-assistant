// Accepts watch?v=, youtu.be/, /embed/, /shorts/ and /live/ links; returns only a privacy-mode embed URL built from the 11-char id.
export function youtubeEmbed(link: string | undefined) {
  if (!link) return null;
  try {
    const u = new URL(link.trim());
    if (!/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(u.hostname)) return null;
    const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v') ?? u.pathname.split('/')[2];
    return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0` : null;
  } catch {
    return null;
  }
}
