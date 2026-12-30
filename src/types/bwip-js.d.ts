declare module 'bwip-js' {
  export interface RenderOptions {
    bcid: string;
    text: string;
    scale?: number;
    scaleX?: number;
    scaleY?: number;
    height?: number;
    width?: number;
    includetext?: boolean;
    textxalign?: 'offleft' | 'left' | 'center' | 'right' | 'offright' | 'justify';
    textsize?: number;
    textfont?: string;
    barcolor?: string;
    textcolor?: string;
    paddingwidth?: number;
    paddingheight?: number;
    paddingtop?: number;
    paddingbottom?: number;
    paddingleft?: number;
    paddingright?: number;
    columns?: number;
    eclevel?: number;
    backgroundcolor?: string;
    [key: string]: unknown;
  }

  function toSVG(options: RenderOptions): string;
  function toCanvas(canvas: HTMLCanvasElement, options: RenderOptions): HTMLCanvasElement;

  const bwipjs: {
    toSVG: typeof toSVG;
    toCanvas: typeof toCanvas;
  };
  export default bwipjs;
}
