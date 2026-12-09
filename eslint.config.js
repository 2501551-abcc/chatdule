// 書き方のルール。ここで決めたルールに違反すると、PRの自動チェック（CI）で落ちる。
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules", "apps/**", "coverage", "dist"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      // any は禁止。型があいまいなままだと、メンバー間でデータの形がずれる
      "@typescript-eslint/no-explicit-any": "error",
      // 名前の付け方をそろえる（変数・関数は camelCase、型は PascalCase、定数は UPPER_CASE も可）
      "@typescript-eslint/naming-convention": [
        "error",
        { selector: "default", format: ["camelCase"], leadingUnderscore: "allow" },
        { selector: "variable", format: ["camelCase", "UPPER_CASE", "PascalCase"] },
        { selector: "typeLike", format: ["PascalCase"] },
        { selector: "objectLiteralProperty", format: null },
        { selector: "typeProperty", format: null },
        { selector: "import", format: null },
      ],
      // Date を直接 new しない。日時は src/shared/time.ts の関数だけで扱う
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Date']",
          message: "日時は src/shared/time.ts の関数を使ってください（日本時間のずれを防ぐため）",
        },
      ],
    },
  },
  {
    files: ["src/shared/time.ts"],
    rules: { "no-restricted-syntax": "off" },
  },
  {
    // core（判定などのロジック）は、外の世界（LINE・AI・DB）に直接さわらない
    files: ["src/core/**/*.ts"],
    // テストでは見本（adapters）を差し込んでよい
    ignores: ["src/core/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/adapters/**"],
              message: "core から adapters は使えません。ports.ts の型を通して受け取ってください",
            },
            { group: ["**/functions/**"], message: "core から functions は使えません" },
          ],
        },
      ],
    },
  },
  {
    // shared は一番下の層。ほかのフォルダを読み込まない
    files: ["src/shared/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/core/**", "**/adapters/**", "**/functions/**"],
              message: "shared からほかのフォルダは使えません",
            },
          ],
        },
      ],
    },
  },
);
