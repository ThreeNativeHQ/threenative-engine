export function Menu() {
  return (
    <div className="pointer-events-none absolute bottom-6 left-6 rounded-2xl border-2 border-line bg-panel/85 backdrop-blur-sm px-4 py-3 text-xs font-bold tracking-wide text-text shadow-none">
      arrows / WASD run · space jump (chain 3 for the triple, again in the air) · C slide, then
      jump: long jump · C in the air: ground pound · jump at a wall: wall kick · shift dash · R
      restart
    </div>
  );
}
