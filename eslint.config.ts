import antfu from "@antfu/eslint-config";

export default antfu({
    formatters: {
        markdown: "prettier",
    },

    stylistic: {
        indent: 4,
        quotes: "double",
        semi: true,
        braceStyle: "stroustrup",
    },

    typescript: {
        tsconfigPath: "tsconfig.json",
    },
});
