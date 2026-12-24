/** Runs before the page paints (inlined in the layout), so a dark choice never flashes light. */
export const themeBootScript = `try{var t=localStorage.getItem('confluence:theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;
