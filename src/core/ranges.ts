// 記住一段文字裡哪些位置已經有人佔了。原本每找到一處就跟已經找到的逐一比對，找到幾萬處時要好幾秒，
// 改成每個位置一個記號，花的時間只跟文字的長度有關。範圍是 [start, end)
export class Taken {
  readonly #marks: Uint8Array;
  constructor(length: number) {
    this.#marks = new Uint8Array(length);
  }
  add(start: number, end: number) {
    this.#marks.fill(1, start, end);
  }
  overlaps(start: number, end: number): boolean {
    for (let i = start; i < end; i++) if (this.#marks[i]) return true;
    return false;
  }
}
