// 只记录笔画方向直方图作为外观参照，不保留彩色图像。对比同一字形不同缩放，
// 用左右偏旁的梯度结构把炮、砲与馬、傌分开。没有明显优势时不据此改字。
export function hog(tile) {
  if (!tile || tile.length !== 400) return []
  const hist = Array(4 * 4 * 6).fill(0)
  for (let y = 1; y < 19; y++)
    for (let x = 1; x < 19; x++) {
      const i = 20 * y + x
      const u = tile[i + 1] - tile[i - 1],
        v = tile[i + 20] - tile[i - 20]
      if ((x - 9.5) ** 2 + (y - 9.5) ** 2 > 93) continue
      const angle = (Math.atan2(v, u) / Math.PI + 2) * 6
      const lo = Math.floor(angle),
        frac = angle - lo
      const id = 6 * (Math.floor(y / 5) * 4 + Math.floor(x / 5))
      const m = Math.hypot(u, v)
      hist[id + (lo % 6)] += m * (1 - frac)
      hist[id + ((lo + 1) % 6)] += m * frac
    }
  const norm = Math.hypot(...hist) || 1
  return hist.map((x) => Math.round((x * 500) / norm))
}

// JJ 象棋和 VinXiangQi 公开示例中，经人工核对的两类明子特征。
const refs = {
  C: [
    [
      28, 0, 0, 5, 31, 14, 52, 104, 111, 14, 17, 47, 35, 51, 71, 50, 31, 31, 24,
      15, 0, 1, 34, 13, 44, 141, 52, 31, 3, 10, 38, 96, 82, 57, 54, 15, 15, 64,
      81, 65, 32, 26, 23, 152, 33, 5, 0, 2, 38, 37, 27, 52, 32, 40, 86, 124, 38,
      8, 33, 72, 4, 26, 44, 140, 74, 23, 19, 49, 93, 38, 17, 9, 1, 1, 1, 1, 23,
      4, 1, 0, 4, 48, 54, 12, 0, 12, 28, 143, 47, 0, 0, 1, 36, 32, 5, 2,
    ],
    [
      26, 2, 0, 2, 23, 25, 61, 107, 93, 15, 15, 50, 27, 44, 27, 32, 56, 31, 24,
      11, 5, 2, 24, 18, 43, 103, 81, 12, 14, 15, 42, 93, 71, 45, 47, 29, 11, 45,
      74, 73, 47, 17, 19, 181, 33, 5, 0, 1, 23, 27, 36, 49, 61, 44, 56, 68, 44,
      9, 40, 93, 7, 10, 41, 154, 95, 17, 4, 36, 136, 38, 15, 10, 0, 1, 0, 5, 18,
      15, 1, 0, 6, 86, 54, 2, 0, 8, 26, 138, 50, 0, 2, 3, 5, 28, 6, 10,
    ],
    [
      14, 41, 21, 34, 0, 0, 71, 32, 29, 5, 14, 65, 27, 56, 42, 22, 46, 35, 31,
      8, 0, 0, 30, 10, 18, 85, 35, 46, 19, 12, 83, 103, 93, 35, 56, 33, 8, 28,
      84, 84, 69, 10, 20, 177, 27, 2, 1, 2, 23, 154, 76, 16, 11, 0, 34, 26, 7,
      26, 103, 117, 9, 14, 47, 149, 85, 13, 0, 26, 117, 43, 18, 15, 3, 7, 0, 2,
      13, 8, 0, 0, 4, 36, 67, 7, 0, 11, 36, 106, 48, 0, 0, 10, 11, 30, 9, 8,
    ],
  ],
  N: [
    [
      52, 31, 0, 0, 0, 2, 117, 61, 31, 3, 33, 9, 75, 27, 4, 0, 15, 73, 0, 0, 1,
      0, 1, 1, 113, 42, 0, 0, 6, 40, 60, 28, 88, 22, 29, 29, 66, 41, 61, 98, 37,
      24, 15, 5, 2, 39, 93, 67, 9, 36, 91, 117, 14, 29, 24, 25, 91, 79, 52, 47,
      35, 43, 74, 57, 151, 48, 72, 193, 32, 0, 1, 7, 1, 7, 3, 5, 21, 3, 0, 1, 0,
      42, 47, 16, 23, 39, 37, 36, 62, 69, 6, 51, 38, 0, 0, 0,
    ],
    [
      0, 83, 45, 0, 4, 0, 52, 140, 28, 23, 22, 21, 101, 44, 26, 2, 28, 32, 14,
      3, 1, 0, 0, 2, 59, 104, 33, 4, 46, 67, 109, 101, 18, 2, 14, 67, 61, 57,
      59, 19, 16, 52, 28, 1, 6, 77, 78, 56, 119, 66, 7, 1, 15, 27, 25, 42, 80,
      133, 78, 21, 49, 44, 44, 71, 107, 74, 77, 139, 35, 23, 0, 7, 5, 5, 11, 13,
      30, 21, 7, 5, 10, 54, 23, 19, 5, 18, 28, 33, 55, 54, 18, 27, 13, 0, 4, 3,
    ],
    [
      68, 23, 0, 0, 0, 1, 107, 46, 31, 1, 16, 40, 146, 35, 0, 0, 0, 58, 1, 1, 0,
      0, 0, 3, 81, 64, 15, 40, 28, 46, 70, 59, 45, 35, 48, 10, 90, 39, 70, 74,
      42, 55, 31, 10, 9, 124, 56, 35, 17, 36, 96, 97, 24, 13, 29, 57, 85, 77,
      76, 26, 47, 66, 57, 62, 78, 16, 81, 184, 31, 6, 5, 2, 2, 10, 3, 2, 18, 11,
      4, 2, 15, 73, 34, 14, 36, 33, 40, 28, 53, 67, 8, 37, 17, 3, 0, 0,
    ],
    [
      3, 72, 13, 0, 0, 0, 71, 104, 37, 14, 12, 7, 150, 51, 11, 0, 1, 40, 9, 0,
      1, 0, 0, 5, 136, 60, 9, 0, 25, 89, 112, 49, 22, 17, 17, 50, 59, 65, 17,
      50, 32, 35, 50, 1, 2, 66, 87, 75, 125, 49, 34, 16, 31, 37, 3, 25, 118,
      130, 52, 11, 22, 48, 72, 79, 38, 41, 59, 163, 29, 2, 0, 3, 1, 15, 14, 12,
      14, 0, 1, 0, 12, 44, 27, 2, 12, 14, 34, 21, 37, 75, 11, 28, 10, 7, 0, 3,
    ],
  ],
}
function appearance(rows) {
  const sim = { C: 0, N: 0 }
  for (const row of rows) {
    const v = hog(row?.[11])
    if (!v.length) continue
    for (const letter of ['N', 'C'])
      for (const ref of refs[letter]) {
        const similarity = ref.reduce((a, b, i) => a + b * v[i], 0) / 250000
        sim[letter] = Math.max(sim[letter], similarity)
      }
  }
  return sim
}
export function distinguish(candidate, alt, first) {
  const votes = [candidate, alt].filter(Boolean)
  const shape = appearance(votes)
  const raw = first.toUpperCase()
  const shapeBest = shape.C > shape.N ? 'C' : 'N'
  const strong = shape[shapeBest] > 0.86 && Math.abs(shape.C - shape.N) > 0.095
  const prob = (i) =>
    votes.reduce((n, b) => n + (b[8]?.[i] ?? (b[6] === i ? b[7] : 0)), 0) /
    votes.length
  const c = prob(5),
    n = prob(2)
  const other = raw === 'C' ? 'N' : 'C'
  const opposition = raw === 'C' ? n : c
  const same = raw === 'C' ? c : n
  const conflict =
    opposition > 0.34 ||
    votes.some((b) => b[6] === (raw === 'C' ? 2 : 5) && b[7] > 0.55) ||
    (strong && shapeBest !== raw)
  let kind = raw,
    uncertain = false
  if (shape[shapeBest] > 0.925 && Math.abs(shape.C - shape.N) > 0.145) {
    kind = shapeBest
  } else if (
    strong &&
    (shapeBest === raw || opposition > 0.32 || candidate[1] < 0.68)
  ) {
    kind = shapeBest
    uncertain = kind !== raw && opposition < 0.4
  } else if (
    opposition > 0.79 &&
    same < 0.15 &&
    votes.every((b) => b[6] === (raw === 'C' ? 2 : 5))
  ) {
    kind = other
    uncertain = candidate[1] > 0.82
  } else if (conflict && (opposition > same || candidate[1] < 0.7))
    uncertain = true
  else if (candidate[1] < 0.42 && same < 0.6) uncertain = true
  return { kind, uncertain, conflict, shape, c, n }
}
