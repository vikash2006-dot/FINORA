"use client";

import { motion, useReducedMotion } from "motion/react";

export function PreviewMotion({ children }: { children: React.ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={false}
      whileHover={reduced ? undefined : { y: -3 }}
      transition={{ duration: 0.2 }}
    >
      {children}
    </motion.div>
  );
}
