/** A page opened inside LINE, Facebook, Messenger, Instagram, TikTok or another Android WebView, where Google refuses sign-in. */
export const isInAppBrowser = (userAgent: string) =>
  /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|musical_ly|BytedanceWebview|; wv\)/.test(userAgent);
