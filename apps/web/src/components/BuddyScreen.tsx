"use client";

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import { useTexture } from "@react-three/drei";
import { SRGBColorSpace } from "three";

// cat-talking-a and cat-talking-b sampled at 12 fps, packed left to right.
const GRID = 6;
const FPS = 12;

export function BuddyScreen({ size, animate }: { size: number; animate: boolean }) {
  const source = useTexture(animate ? "/characters/cat-screen.webp" : "/characters/cat-idle.webp");
  const map = useMemo(() => {
    // Each board owns its UV offset. Leave the cached texture untouched.
    const texture = source.clone();
    texture.colorSpace = SRGBColorSpace;
    if (animate) texture.repeat.set(1 / GRID, 1 / GRID);
    return texture;
  }, [animate, source]);
  useEffect(() => () => map.dispose(), [map]);

  useFrame(({ clock }) => {
    if (!animate) return;
    const frame = Math.floor(clock.elapsedTime * FPS) % (GRID * GRID);
    const row = Math.floor(frame / GRID);
    map.offset.set((frame % GRID) / GRID, (GRID - 1 - row) / GRID);
  });

  return (
    <>
      <planeGeometry args={[size, size]} />
      <meshBasicMaterial map={map} toneMapped={false} />
    </>
  );
}
