import { cva, type VariantProps } from "class-variance-authority";
import { twMerge } from "tailwind-merge";
export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-semibold text-sm transition-colors disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "text-white bg-[#10594e] hover:bg-[#093e37]",
        outline: "bg-white border border-[#d3dfd9] hover:bg-[#f0f6f2]",
        ghost: "hover:bg-[#e2efe8]",
      },
    },
    defaultVariants: { variant: "default" },
  },
);
export function Button({
  className,
  variant,
  ...p
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      className={twMerge(buttonVariants({ variant }), className)}
      {...p}
    />
  );
}
