// Stand-in for the `herdr` host module: the test sets the layout tree and the shared state.
export const state = { layout: null, shared: {}, set: [] };

export const layout = () => state.layout;
export const shared = (key) => state.shared[key];
export function setShared(key, value) {
  state.shared[key] = value;
  state.set.push([key, value]);
  return null;
}
