(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.P4PictureView = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const normalize = (turns) => Number.isInteger(turns) ? ((turns % 4) + 4) % 4 : 0;
  const size = (width, height, turns) => normalize(turns) % 2 ? [height, width] : [width, height];
  function project([u, v], turns) {
    switch (normalize(turns)) {
      case 1: return [1 - v, u];
      case 2: return [1 - u, 1 - v];
      case 3: return [v, 1 - u];
      default: return [u, v];
    }
  }
  const unproject = (point, turns) => project(point, -normalize(turns));
  return {normalize, size, project, unproject};
});
