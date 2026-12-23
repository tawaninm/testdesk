import { onBeforeUnmount, onMounted } from "vue";

/**
 * Calls `draw` on mount and whenever one of the watched elements changes size or a font arrives.
 * Returns a function that asks for a redraw in the next frame.
 */
export function useRedraw(draw: () => void, watched: () => (Element | null | undefined)[]): () => void {
  let frame = 0;
  function redraw(): void {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  const observer = new ResizeObserver(redraw);

  onMounted(() => {
    draw();
    for (const el of watched()) if (el) observer.observe(el);
    document.fonts.addEventListener("loadingdone", redraw);
  });
  onBeforeUnmount(() => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    document.fonts.removeEventListener("loadingdone", redraw);
  });
  return redraw;
}
