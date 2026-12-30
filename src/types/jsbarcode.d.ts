declare module 'jsbarcode' {
  interface JsBarcodeOptions {
    format?: string;
    width?: number;
    height?: number;
    displayValue?: boolean;
    fontSize?: number;
    textMargin?: number;
    margin?: number;
    marginTop?: number;
    marginBottom?: number;
    marginLeft?: number;
    marginRight?: number;
    lineColor?: string;
    background?: string;
    font?: string;
    fontOptions?: string;
    valid?: (valid: boolean) => void;
  }

  function JsBarcode(
    element: SVGElement | HTMLCanvasElement | HTMLImageElement | string,
    data: string,
    options?: JsBarcodeOptions
  ): void;

  export default JsBarcode;
}
