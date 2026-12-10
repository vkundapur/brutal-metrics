// Pure logic of serve-sim.js's helper reply: no Herdr imports, so it runs under `node --test`.
// A stuck helper can print nothing useful, and then the missing address would surface as "Invalid URL".

export function streamUrlOf(helper) {
  const url = helper?.streamUrl;
  if (typeof url !== "string" || !url) throw new Error("serve-sim gave no stream address. Retrying…");
  return url;
}
