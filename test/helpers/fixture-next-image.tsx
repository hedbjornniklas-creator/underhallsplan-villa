import type { ComponentProps } from 'react'

export default function FixtureImage({ fill, unoptimized: _unoptimized, priority: _priority, style, alt, ...props }:
  ComponentProps<'img'> & { fill?: boolean; unoptimized?: boolean; priority?: boolean }) {
  const fillStyle = fill ? { position: 'absolute' as const, inset: 0, width: '100%', height: '100%', objectFit: 'contain' as const } : undefined
  return <img {...props} alt={alt ?? ''} style={{ ...fillStyle, ...style }} />
}
