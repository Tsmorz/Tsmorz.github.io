'use strict';
// The calibration board (the firmware's charuco.h, as OpenCV's
// CharucoBoard): cols × rows squares, (0, 0) black, a marker in every white
// square in row-major order, side `marker` of a square, its 4 × 4 code
// inside a black border one cell wide, bits row by row from the top left,
// most significant first, 1 = white. In board units (squares): the black
// rectangles, then the white ones (the markers' white bits) on top.
function boardRects(B) {
  const black = [], white = [], m = (1 - B.marker) / 2, cell = B.marker / 6;
  let id = 0;
  for (let r = 0; r < B.rows; r++)
    for (let c = 0; c < B.cols; c++) {
      if (!((c + r) & 1)) { black.push([c, r, 1, 1]); continue; }
      const code = B.codes[id++];
      black.push([c + m, r + m, B.marker, B.marker]);
      for (let v = 0; v < 4; v++)
        for (let u = 0; u < 4; u++)
          if ((code >> (15 - (4 * v + u))) & 1)
            white.push([c + m + (u + 1) * cell, r + m + (v + 1) * cell, cell, cell]);
    }
  return {black, white};
}
