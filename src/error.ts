// ソースの中の場所。行も文字も 1 から数える
export interface Position {
  line: number;
  column: number;
}

// Kotobuna のコンパイルエラー。メッセージは日本語で書く
export class KotobunaError extends Error {
  readonly pos: Position;

  constructor(message: string, pos: Position) {
    super(message);
    this.name = "KotobunaError";
    this.pos = pos;
  }
}

// Kotobuna の警告。変換は止めずに続ける
export interface KotobunaWarning {
  message: string;
  pos: Position;
}

export function formatError(fileName: string, error: KotobunaError): string {
  return `${fileName} の ${error.pos.line} 行目 ${error.pos.column} 文字目：${error.message}`;
}

export function formatWarning(fileName: string, warning: KotobunaWarning): string {
  return `${fileName} の ${warning.pos.line} 行目 ${warning.pos.column} 文字目：警告：${warning.message}`;
}
