declare module "*.png" {
  const imageAsset: number;
  export default imageAsset;
}

declare module "*.wav" {
  const audioAsset: number;
  export default audioAsset;
}

declare module "whatwg-url-without-unicode" {
  export const URL: typeof globalThis.URL;
}
