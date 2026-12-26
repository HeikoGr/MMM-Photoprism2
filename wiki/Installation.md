# Installation

## Requirements

- Node.js `>=22.22.2 <23` or `>=24`, the same range as MagicMirror² 2.38 (`engines` in `package.json`)
- A reachable PhotoPrism instance
- A PhotoPrism API key with access to the target album

## Install The Module

```bash
cd ~/MagicMirror/modules
git clone https://github.com/HeikoGr/MMM-Photoprism2.git
cd MMM-Photoprism2
npm ci --omit=dev
```

Continue with [Quick Start](Quick-Start).