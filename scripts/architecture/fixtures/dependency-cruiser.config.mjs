import config from "../../../dependency-cruiser.config.mjs";

export default {
  ...config,
  options: {
    ...config.options,
    tsConfig: { fileName: "tsconfig.json" },
  },
};
