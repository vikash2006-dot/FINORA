import type { ButtonHTMLAttributes } from "react";
import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonClass = cva("button", {
  variants: {
    variant: {
      primary: "button-primary",
      outline: "button-outline",
      quiet: "button-quiet",
    },
  },
  defaultVariants: { variant: "primary" },
});

export function Button({
  className,
  variant,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "outline" | "quiet";
}) {
  return (
    <button className={cn(buttonClass({ variant }), className)} {...props} />
  );
}
