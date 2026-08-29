import englishMessages from "../../messages/en.json";

type WidenMessageValues<Value> = {
  [Key in keyof Value]: Value[Key] extends string ? string : never;
};

type GlobalErrorCopy = WidenMessageValues<
  typeof englishMessages.AppState.globalError
>;

export const globalErrorCopy = englishMessages.AppState
  .globalError satisfies GlobalErrorCopy;
