// 帳號名字的長度上限（B23）：太長會把各頁表頭擠壞。數字跟伺服器同一個（server/src/accounts.rs 的 MAX_NAME_CHARS），
// 型別從 Rust 產生（MaxNameChars 就是那個數字）：伺服器改了數字，這裡編譯不過。照看得到的字算，跟密碼一樣。
import type { MaxNameChars } from '#lib/api-types/MaxNameChars.js';
import { charCount } from '#lib/core';

export const MAX_NAME_CHARS: MaxNameChars = 30;

/** 名字（前後空白不算）有幾個字。 */
export const nameLength = (name: string): number => charCount(name.trim());
