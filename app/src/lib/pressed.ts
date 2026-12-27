/** Toggle buttons: phones announce `selected`, browsers only `pressed` (and ignore `selected` on a button). */
export const pressed = (on?: boolean) => ({ 'aria-selected': on, 'aria-pressed': on });
