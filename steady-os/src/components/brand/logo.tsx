import { useId } from "react";
import type { Brand } from "@/lib/auth/context";
import { cn } from "@/lib/ui/cn";

// Steady Water Co.'s logo, with the same shapes as on steadywaterco.com. The dark parts follow the text colour, as in the site's version for dark backgrounds.
const DROP = "M394.5 -1C341.7 67 289.1 135.1 236.5 203.2C196.1 255.4 133 331 100.6 384.8C58 455.7 16.7 572.3 70.9 647.1C107 697 171.2 711.8 229.7 709.1C264.9 707.5 303.8 699 338.7 692.9C391.4 683.7 492.5 668.7 543.2 678.7C586.8 687.3 614.6 709.3 610.7 756.5C599.8 885.9 462.1 921.5 357.4 944C317.1 952.6 277 960.9 236.8 969.4C264.5 977.2 281.7 983.3 311 988.8C395.6 1004.8 491.7 999.3 571.8 966.6C639.7 938.9 702.2 889.1 736.4 823.3C761.9 774.3 768.7 718.6 743.7 667.9C722.7 625.3 683.4 594.7 640.5 575.8C476.9 503.7 246.3 635 184.7 520.3C172.3 497.3 170.1 465.1 177.5 440.2C184.5 416.5 229.4 345.3 245.1 323.3C256.6 307.1 273.4 287.2 286.1 270.9C324.2 222 362.4 173.2 400.6 124.3C485.2 229.6 569.5 335.9 653.6 441.7C621.5 431.6 607 425.7 572.7 420.1C490.7 406.7 412.9 425.3 340.8 465.1C314.6 479.6 297.9 492.3 273.7 508.5C400 478.9 548.2 457.1 671.8 508.7C700 520.5 727.5 537.3 749.5 558.6C758.4 567.1 765.5 577 773 584.2C768.9 552.3 768.8 536.9 760 504.4C729.7 392.1 646.8 307.1 575.1 219.4C515 145.9 454.7 72.5 394.5 -1Z";
const SWOOSH = "M9.1 656.7C6.6 673.7 3.2 688.3 1.8 705.9C-3.1 768.7 15.9 824.6 63.1 867.5C112 912 177.2 920.4 240.2 909.1C262.5 905.1 276.9 899.5 297.7 893.2C325.1 884.9 336.6 881.1 362.5 867.7C420.4 837.7 468.2 800.7 519.5 761.4C492.1 761.9 470.7 760.9 442.3 763.2C372.3 769 239.6 790.3 177.3 785.7C146.4 783.4 120.8 776.6 94.1 760.4C64.6 742.5 40.2 716.6 23.7 686.3C18.6 676.8 14.2 666.1 9.1 656.7Z";
const NAME = "M295.1 169.8Q282.2 169.8 270.4 166.4Q258.5 162.9 251.2 157.4L259.7 138.6Q266.6 143.5 276.1 146.7Q285.6 149.8 295.3 149.8Q302.7 149.8 307.3 148.3Q311.8 146.9 313.9 144.2Q316 141.6 316 138.3Q316 134 312.6 131.4Q309.2 128.8 303.7 127.2Q298.1 125.6 291.4 124.1Q284.8 122.7 278 120.6Q271.3 118.5 265.8 115.1Q260.2 111.7 256.8 106.1Q253.4 100.5 253.4 91.9Q253.4 82.7 258.4 75.1Q263.3 67.5 273.4 63Q283.5 58.4 298.9 58.4Q308.9 58.4 318.8 60.8Q328.7 63.2 336.2 67.9L328.5 86.8Q321 82.5 313.4 80.5Q305.8 78.4 298.6 78.4Q291.4 78.4 286.8 80.1Q282.2 81.8 280.2 84.5Q278.1 87.3 278.1 90.7Q278.1 94.9 281.5 97.5Q285 100 290.5 101.6Q296 103.1 302.8 104.6Q309.5 106 316.2 108.1Q322.8 110.2 328.4 113.5Q333.9 116.9 337.3 122.4Q340.8 128 340.8 136.5Q340.8 145.5 335.7 153.1Q330.7 160.6 320.6 165.2Q310.5 169.8 295.1 169.8ZM381.7 168V80.6H347.2V60.2H441.1V80.6H406.7V168ZM454.2 168V60.2H535.6V80.3H479V147.9H537.7V168ZM477.2 123V103.6H529.1V123ZM548.5 168 596.5 60.2H621.2L669.3 168H643.3L603.7 72.9H613.6L574.1 168ZM572.6 144.9 579.2 126H634.7L641.3 144.9ZM680 168V60.2H728.9Q746.6 60.2 759.9 66.9Q773.3 73.6 780.8 85.7Q788.3 97.7 788.3 114.1Q788.3 130.5 780.8 142.6Q773.3 154.6 759.9 161.3Q746.6 168 728.9 168ZM705 147.6H727.8Q738.5 147.6 746.4 143.5Q754.3 139.4 758.7 131.9Q763.1 124.3 763.1 114.1Q763.1 103.8 758.7 96.3Q754.3 88.8 746.4 84.8Q738.5 80.7 727.8 80.7H705ZM827.8 168V124L833.5 139.1L786 60.2H812.5L848.8 120.7H833.6L870.1 60.2H894.5L847.2 139.1L852.7 124V168ZM389 233.8 377.2 198H385.8L396 229.7H391.7L402.3 198H410L420.2 229.7H416.1L426.5 198H434.4L422.7 233.8H413.8L404.8 205.9H407.1L397.9 233.8ZM443.5 233.8 459.4 198H467.6L483.6 233.8H474.9L461.8 202.2H465.1L452 233.8ZM451.5 226.1 453.7 219.8H472.1L474.3 226.1ZM502.2 233.8V204.8H490.8V198H521.9V204.8H510.5V233.8ZM537.5 233.8V198H564.5V204.7H545.7V227.1H565.2V233.8ZM545.1 218.8V212.4H562.3V218.8ZM583.5 233.8V198H598.8Q606.2 198 610.4 201.5Q614.5 204.9 614.5 211Q614.5 214.9 612.6 217.8Q610.7 220.7 607.3 222.2Q603.8 223.8 599 223.8H588.1L591.8 220.2V233.8ZM606.3 233.8 597.3 220.8H606.1L615.2 233.8ZM591.8 221.1 588.1 217.2H598.5Q602.3 217.2 604.2 215.5Q606.1 213.9 606.1 211Q606.1 208 604.2 206.4Q602.3 204.7 598.5 204.7H588.1L591.8 200.8ZM676.1 234.4Q671.9 234.4 668.4 233Q664.9 231.6 662.3 229.2Q659.7 226.7 658.2 223.3Q656.8 219.9 656.8 215.9Q656.8 211.8 658.2 208.5Q659.7 205.1 662.3 202.6Q664.9 200.1 668.4 198.8Q672 197.4 676.1 197.4Q680.8 197.4 684.6 199Q688.3 200.6 690.9 203.7L685.6 208.6Q683.7 206.5 681.5 205.5Q679.2 204.4 676.5 204.4Q674 204.4 671.9 205.2Q669.9 206.1 668.3 207.6Q666.8 209.1 666 211.2Q665.1 213.3 665.1 215.9Q665.1 218.4 666 220.5Q666.8 222.6 668.3 224.2Q669.9 225.7 671.9 226.5Q674 227.3 676.5 227.3Q679.2 227.3 681.5 226.3Q683.7 225.2 685.6 223.1L690.9 228Q688.3 231.1 684.6 232.7Q680.8 234.4 676.1 234.4ZM724.3 234.4Q720.1 234.4 716.5 233Q712.9 231.6 710.3 229.1Q707.7 226.6 706.2 223.2Q704.8 219.9 704.8 215.9Q704.8 211.9 706.2 208.5Q707.7 205.2 710.3 202.7Q712.9 200.1 716.5 198.8Q720.1 197.4 724.3 197.4Q728.5 197.4 732.1 198.8Q735.7 200.1 738.3 202.6Q740.9 205.1 742.4 208.5Q743.8 211.9 743.8 215.9Q743.8 219.9 742.4 223.3Q740.9 226.6 738.3 229.1Q735.7 231.6 732.1 233Q728.5 234.4 724.3 234.4ZM724.3 227.3Q726.7 227.3 728.7 226.5Q730.8 225.7 732.3 224.1Q733.8 222.6 734.6 220.5Q735.5 218.4 735.5 215.9Q735.5 213.3 734.6 211.2Q733.8 209.1 732.3 207.6Q730.8 206.1 728.7 205.2Q726.7 204.4 724.3 204.4Q721.9 204.4 719.9 205.2Q717.8 206.1 716.3 207.6Q714.8 209.1 714 211.2Q713.1 213.3 713.1 215.9Q713.1 218.4 714 220.5Q714.8 222.6 716.3 224.1Q717.8 225.7 719.9 226.5Q721.9 227.3 724.3 227.3ZM763.2 234.1Q761.1 234.1 759.7 232.7Q758.2 231.3 758.2 229.2Q758.2 226.9 759.7 225.6Q761.1 224.2 763.2 224.2Q765.3 224.2 766.7 225.6Q768.2 226.9 768.2 229.2Q768.2 231.3 766.7 232.7Q765.3 234.1 763.2 234.1ZM911 85.2V65H903V60.2H924.8V65H916.8V85.2ZM927.4 85.2V60.2H932.2L942.8 77.9H940.3L950.7 60.2H955.5L955.5 85.2H950.1L950.1 68.6H951.1L942.7 82.6H940.1L931.6 68.6H932.8V85.2Z";

const Stops = ({ colors }: { colors: string[] }) => colors.map((c, i) => <stop key={i} offset={i / (colors.length - 1)} stopColor={c} />);

/** The drop on its own, for small spaces. */
export function LogoMark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 770 1000" className={cn("size-8 shrink-0 text-[#0b1829] dark:text-white", className)} aria-hidden>
      <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="80" x2="0" y2="1000"><Stops colors={["#00adef", "#2d9dd6", "#4892c5"]} /></linearGradient></defs>
      <path fill={`url(#${id})`} d={DROP} /><path fill="currentColor" d={SWOOSH} />
    </svg>
  );
}

/** The drop with the company name. Give it a height; the width follows. */
export function Logo({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 958.1 266.5" className={cn("h-9 w-auto shrink-0 text-[#0b1829] dark:text-white", className)} role="img" aria-label="Steady Water Co.">
      <defs>
        <linearGradient id={`${id}d`} gradientUnits="userSpaceOnUse" x1="0" y1="80" x2="0" y2="1000"><Stops colors={["#00adef", "#2d9dd6", "#4892c5"]} /></linearGradient>
        <linearGradient id={`${id}l`}><Stops colors={["#4892c5", "#00adef"]} /></linearGradient>
        <linearGradient id={`${id}r`}><Stops colors={["#00adef", "#4892c5"]} /></linearGradient>
      </defs>
      <g transform="scale(0.2665)"><path fill={`url(#${id}d)`} d={DROP} /><path fill="currentColor" d={SWOOSH} /></g>
      <path fill="currentColor" d={NAME} />
      <path fill={`url(#${id}l)`} d="M251 212h90v8h-90z" /><path fill={`url(#${id}r)`} d="M804 212h90v8h-90z" />
    </svg>
  );
}

const initial = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();

/** The browser tab's icon. Another company gets its own initial, never Steady's drop. */
export function TabIcon({ home, name, brand }: { home: boolean; name: string; brand: Partial<Brand> | null }) {
  if (home) return <><link rel="icon" href="/brand/icon.svg" type="image/svg+xml" /><link rel="apple-touch-icon" href="/brand/icon-180.png" /></>;
  const color = /^#[0-9a-f]{6}$/i.test(brand?.primaryColor ?? "") ? brand!.primaryColor : "#0077b6";
  const letter = initial(name).replace(/[<>&]/g, "");
  return <link rel="icon" type="image/svg+xml" href={`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${color}"/><text x="16" y="22" font-family="sans-serif" font-size="18" font-weight="600" text-anchor="middle" fill="#fff">${letter}</text></svg>`)}`} />;
}

/** Stands in for a company's logo until it has one: its first letter on its own colour. */
export function Initial({ name, brand, className }: { name: string; brand: Partial<Brand> | null; className?: string }) {
  return <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-[9px] text-[15px] font-semibold text-white", className)} style={{ background: brand?.primaryColor || "#0077b6" }}>{initial(name)}</span>;
}
