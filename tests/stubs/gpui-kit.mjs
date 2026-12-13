// Recording stand-ins for the app's UI builders, so a mod's avatar can be rendered in Node.
// Every builder call is kept on the element: { tag, style, kids, alpha }.
export function el(tag) {
  const e = { tag, style: {}, kids: [], alpha: 1 };
  const record = (k, args) => {
    if (k === "children") e.kids.push(...args[0]);
    else if (k === "child") e.kids.push(args[0]);
    else if (k === "opacity") e.alpha = args[0];
    else e.style[k] = args.length === 1 ? args[0] : args;
    return proxy;
  };
  const proxy = new Proxy(e, {
    get(t, k) {
      if (k in t) return t[k];
      return (...args) => record(k, args);
    },
  });
  return proxy;
}

export const div = () => el("div");
export class View { }
