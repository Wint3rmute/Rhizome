// What could differ between the engine in the server and in the browser:
// arithmetic, number formatting, sorting, text and errors.

// Math functions, by a checksum of what they give for many numbers.
let state = 12345;
const random = () => {
  state = (Math.imul(state, 1103515245) + 12345) >>> 0;
  return state / 2 ** 32;
};
const samples = Array.from(
  { length: 2000 },
  () => random() * 10 ** Math.floor(random() * 8 - 4),
);
const checksum = (f) => {
  let sum = 0;
  for (const char of samples.map(f).join())
    sum = (Math.imul(sum, 31) + char.codePointAt(0)) >>> 0;
  return sum.toString(16);
};
for (const name of [
  ...["sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh"],
  ...["asinh", "acosh", "atanh", "exp", "expm1", "log", "log1p", "log10"],
  ...["log2", "cbrt", "sqrt", "fround"],
]) {
  console.log(name, checksum(Math[name]), Math[name](0.3));
}
const other = (i) => samples[(i * 7) % samples.length];
console.log("atan2", checksum((x, i) => Math.atan2(x, other(i))));
console.log("hypot", checksum((x, i) => Math.hypot(x, other(i), 3)));
console.log("**", checksum((x, i) => x ** (other(i) % 9)), 10 ** -3, 1.1 ** 2);
console.log("%", checksum((x, i) => x % other(i)));
console.log("toFixed", checksum((x) => x.toFixed(4)));
console.log("toPrecision", checksum((x) => x.toPrecision(7)));
console.log("toString", checksum((x) => (x * 1e20).toString(7)));
console.log("parseFloat", checksum((x) => parseFloat(x.toFixed(9)) / 3));

console.log(0.1 + 0.2, 1e21, 1e-7, 2n ** 200n, 5 % -3, -7 >> 1);
console.log([10, 9, 1, "b", "a", undefined, null].sort());
console.log(["é", "z", "a", "Ä"].sort((a, b) => a.localeCompare(b)).join());
console.log("straße".toUpperCase(), "e\u0301".normalize("NFC").length);
console.log("a1b22".replace(/(?<n>\d+)/gu, "<$<n>>"), /\p{Lu}/u.test("Ł"));
console.log(new Map([["k", { deep: [1, { er: 2 }] }]]), new Set([1, 2]));
console.log(Object.keys({ b: 1, 2: 1, a: 1, 1: 1 }).join());
console.log(new Float32Array([0.1, 1e40]).join(), new Uint8Array([300]).join());
try {
  null.x;
} catch (error) {
  console.error(error);
}
const depth = (n) => (n === 0 ? 0 : 1 + depth(n - 1));
console.log(depth(500));
throw new RangeError("the end");
