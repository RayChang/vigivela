One fault in what protects your files is put right. Nothing is new to learn or to set.

## Fixes

- **On Linux, a name of another case no longer opens a file.** An order may write only what its work order lists, and a file a check rests on only when it is listed. Names were compared without regard to upper and lower case, so where a project holds two files or directories whose names differ only in case, listing one also opened the other. Now the name must be the same. On a Mac, whose file system usually takes both for one file, nothing changes.
- The specification says what `status` and `report` leave out of "no tool check reads": also a deliverable that a registered check applies to. The program did so already.

## Requirements

As for [0.2.0](https://github.com/RayChang/vigivela/releases/tag/v0.2.0). What 0.2.1 brought is in [its notes](https://github.com/RayChang/vigivela/releases/tag/v0.2.1).

## Install or upgrade

There is no installer or released program yet. Build from source:

```sh
git clone https://github.com/RayChang/vigivela.git
cd vigivela
git checkout v0.2.2
bun install
bun run build
```

The executable is `dist/vigivela`, the CLI and the service in one file. To upgrade from 0.2.x, stop the service (`vigivela service stop`), build this version, and run it. The database keeps its form.
