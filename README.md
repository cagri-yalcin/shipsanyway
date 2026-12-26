# ShipsAnyway

[![tests](https://github.com/cagri-yalcin/shipsanyway/actions/workflows/tests.yml/badge.svg)](https://github.com/cagri-yalcin/shipsanyway/actions/workflows/tests.yml)

**Git hides it. Docker, npm, VS Code or Helm ship it anyway.**

`.gitignore`, `.dockerignore`, `.npmignore`, `.vscodeignore` and `.helmignore` look the same and are often copied from each other. Each program reads the lines in its own way. In `.gitignore`, the line `.env` hides that file in every folder. In `.dockerignore` it hides only the one at the top, so `api/.env` goes into the image with its passwords.

**[Try your list in the browser](https://cagri-yalcin.github.io/shipsanyway/)**. Nothing is sent anywhere.

![An ignore list, and a table of which program ships which file](docs/demo.png)

## Check a project

You need Node.js 20 or newer and Git.

```console
$ npx github:cagri-yalcin/shipsanyway
Docker (.dockerignore) ships 5 files that Git hides, into the build, and the image with COPY . .
  SECRET?  api/.env
  SECRET?  certs/server.pem
           web/  (3 files)

npm (.npmignore) ships 6 files that Git hides, into the package
  SECRET?  .env
  SECRET?  api/.env
  SECRET?  certs/server.pem
           web/  (3 files)
```

It looks at the programs that the folder is set up for: a Dockerfile, a `package.json` that can be published, a VS Code extension, a `Chart.yaml`. It asks Git itself what is hidden, so lists in lower folders count too. It opens only the ignore files and `package.json`, and changes nothing.

`--all` lists every file, `--json` is for other programs. The exit code is 1 when something ships, so it can stop a build.

## The same line in five files

| Line | Git | Docker | npm | VS Code | Helm |
|---|---|---|---|---|---|
| `.env` | every folder | **top folder only** | every folder | **top folder only** | every folder |
| `**/.env` | every folder | every folder | every folder | every folder | **stops with an error** |
| `/.env` | top folder | top folder | top folder | **nothing at all** | top folder |
| `secrets/` then `!secrets/a.txt` | all stays out, a.txt too | only a.txt ships | **all of secrets/ ships** | only a.txt ships | **stops with an error** |

Three more that surprised me:

- **An `.npmignore` switches the `.gitignore` off.** Without one, npm uses `.gitignore`. Add an `.npmignore` with one line in it, and everything that only Git was told about goes into the package.
- **In `.helmignore`, `!keep.txt` hides every other file.** It does not bring a file back. `Chart.yaml` is hidden too, so Helm stops.
- **In `.vscodeignore`, the order does not matter.** One `!` line that matches wins, even if a later line hides the file again.

To hide a file in every folder, write `**/.env` for Docker and VS Code, and `.env` for Git, npm and Helm.

## How it is checked

`bench/real.py` writes random lists into real folders, gives them to the real `git`, `docker build`, `npm pack`, `vsce ls` and `helm package`, and compares what each one ships with what this tool said. In the largest run so far, 2,000 lists for each of the five, all of them agreed (for Helm, its own matching code compiled from source; the automatic checks use the real `helm`).

Every push does it again with new lists. To run it yourself: `python bench/real.py --cases 100`.

## Limits

- For Docker, a file that ships is part of the build. It lands in the image when the Dockerfile copies the whole folder (`COPY . .`), or the folder that the file is in. The tool does not read the Dockerfile.
- If `package.json` has a `"files"` list, that list decides and this tool says so instead of guessing. `npm pack --dry-run` shows the result.
- An `.npmignore` or `.gitignore` in a lower folder counts for npm as well. The tool only reads the ones at the top for npm.
- Measured on Linux. On Windows and macOS, Git and `vsce` can ignore upper and lower case.
- `SECRET?` goes by the name of a file, not by what is in it.

## Before this

The difference between `.gitignore` and `.dockerignore` is [described in many places](https://github.com/balena-io-modules/dockerignore), and there are tools that show the [Docker build context](https://github.com/backplane/contextdir) alone. This one puts five programs next to each other and starts from what Git was told to hide.

npm's and VS Code's own matching library, [minimatch](https://github.com/isaacs/minimatch) (ISC), is included. The fonts are Archivo and DM Mono (OFL).

## Türkçe özet

`.gitignore` dosyasına `.env` yazınca Git o dosyayı bütün klasörlerde gizler. Aynı satır `.dockerignore` içinde **yalnız ana klasördekini** gizler; `api/.env` şifreleriyle birlikte Docker imajına girebilir. ShipsAnyway, aynı listeyi Git, Docker, npm, VS Code ve Helm'in nasıl okuduğunu yan yana gösterir. Komut satırı sürümü bir projeye bakıp "Git'in gizlediği ama diğerlerinin dışarı verdiği" dosyaları listeler. Kurallar gerçek programlarla karşılaştırılarak doğrulandı.

## Licence

MIT. Developed with Claude (AI) by İbrahim Çağrı Yalçın.
