#!/usr/bin/env node
// The command runs the TypeScript sources directly through tsx, so the recordings and the pinned files stay where the
// repository keeps them.
import { register } from 'tsx/esm/api'

register()
await import('../src/cli.ts')
