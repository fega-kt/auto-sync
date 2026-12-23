// Tách link repo ADO Server. Hai dạng:
//   https://<host>/<collection>/<project>/_git/<repo>   (đầy đủ)
//   https://<host>/<collection>/_git/<project>          (dạng ngắn: repo mặc định của project, repo cùng tên project)
// Tên có khoảng trắng được mã hoá trong link (vd "TNT%20-%20TVTL"); trả về tên đã giải mã và `slug` an toàn cho tên thư mục / file.
export function parseAdoUrl(url) {
  const m = String(url).match(/^(https?:\/\/[^/]+)((?:\/[^/]+)*?)\/_git\/([^/?#]+)\/?$/);
  if (!m) throw new Error(`không tách được link repo ADO: ${url}`);
  const [, host, mid, repoEnc] = m;
  const segs = mid.split('/').filter(Boolean);
  const repo = decodeURIComponent(repoEnc);
  let coll, project;
  if (segs.length >= 2) { project = decodeURIComponent(segs.at(-1)); coll = host + '/' + segs.slice(0, -1).join('/'); }
  else { project = repo; coll = host + (segs.length ? '/' + segs[0] : ''); } // dạng ngắn: project = tên repo
  const enc = encodeURIComponent;
  return {
    coll, project, repo, name: repo,
    slug: repo.replace(/[^\w.-]+/g, '_'),
    api: `${coll}/${enc(project)}/_apis/git/repositories/${enc(repo)}`,
    web: `${coll}/${enc(project)}/_git/${enc(repo)}`,
  };
}
