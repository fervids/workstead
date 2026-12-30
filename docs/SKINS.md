# Art skins

The office is drawn in code. A skin replaces its furniture with pictures from an art pack on your own computer. Skins only change how things look.

Please do not add art packs to this repository: most of them, including Studio 08, do not allow their files to be shared.

## Studio 08

1. Download the [free sample](https://oppieh.itch.io/studio-08-office) by oppieh and unzip it.
2. In a [clone of this repository](../CONTRIBUTING.md#get-it-running), run:

   ```bash
   npm run skin:studio08 -- "path/to/Studio08-Office-Free-Sample"
   ```

3. Reload the office page and choose **Studio 08** under **Look**.

## Your own skin

Put a folder in `~/.config/workstead/skins/` with a `manifest.json` and one PNG:

```json
{
  "name": "My office",
  "author": "Me",
  "atlas": "sheet.png",
  "frames": { "oak_desk": { "x": 0, "y": 0, "w": 48, "h": 28 } },
  "roles": { "desk": "oak_desk" }
}
```

- The folder name may use small letters, digits and dashes.
- `roles` can name a frame for `desk`, `chair`, `monitor`, `keyboard`, `mug`, `plant`, `cornerPlant`, `planter`, `cat`, `bookcase`, `sofa` and `coffee`. Anything you leave out stays drawn in code.
- `ornaments` (optional) is a list of frames that vary per desk.
- `screen` (optional) is the display area inside the monitor frame, as `x, y, w, h`.
- `seatLift` (optional) raises seated people by up to 12 pixels.

If you changed `dataFile`, the `skins` folder is looked for next to that file.
