/**
 * Color themes. Each theme is a set of CSS custom properties written inline on
 * the root <svg> element, so a rendered file can be re-themed by overriding one
 * variable and needs no external stylesheet.
 */

export type ThemeName = 'light' | 'dark'

export interface Theme {
  name: ThemeName
  variables: Record<string, string>
}

export const THEME_NAMES: readonly ThemeName[] = ['light', 'dark']

const FONT_SANS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const FONT_MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"

export const THEMES: Record<ThemeName, Theme> = {
  light: {
    name: 'light',
    variables: {
      '--dg-bg': '#ffffff',
      '--dg-text': '#1f2328',
      '--dg-muted': '#59636e',
      '--dg-node-fill': '#f6f8fa',
      '--dg-node-stroke': '#d0d7de',
      '--dg-header-fill': '#eaeef2',
      '--dg-participant-fill': '#ddf4ff',
      '--dg-edge': '#59636e',
      '--dg-accent': '#0969da',
      '--dg-lifeline': '#afb8c1',
      '--dg-label-bg': '#ffffff',
      '--dg-note-fill': '#fff8c5',
      '--dg-font-sans': FONT_SANS,
      '--dg-font-mono': FONT_MONO,
    },
  },
  dark: {
    name: 'dark',
    variables: {
      '--dg-bg': '#0d1117',
      '--dg-text': '#e6edf3',
      '--dg-muted': '#9198a1',
      '--dg-node-fill': '#161b22',
      '--dg-node-stroke': '#30363d',
      '--dg-header-fill': '#1c2129',
      '--dg-participant-fill': '#121d2f',
      '--dg-edge': '#9198a1',
      '--dg-accent': '#58a6ff',
      '--dg-lifeline': '#30363d',
      '--dg-label-bg': '#0d1117',
      '--dg-note-fill': '#3a3418',
      '--dg-font-sans': FONT_SANS,
      '--dg-font-mono': FONT_MONO,
    },
  },
}
