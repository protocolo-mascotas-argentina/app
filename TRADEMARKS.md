# Name and logo

The code in this repository is free software under the GNU Affero General Public License v3.0 or later (see `LICENSE`).
That license covers the code only. It does not grant any right to the **"Misión Mascota"** name or to the logos and
icons in `public/icons/`.

People who lose a pet are easy targets for scams, so they must be able to tell the official app apart from a copy.

## You may

- Say your project is based on, forked from or compatible with Misión Mascota.
- Use the name in plain text to refer to this project or to misionmascota.org.
- Run an unmodified build for testing or development.

## You may not, without written permission

- Publish a modified version, or run one for other people, under the name "Misión Mascota" or a confusingly similar
  name.
- Use the Misión Mascota logos or icons in a modified version.
- Suggest that your version is official or endorsed by Misión Mascota.

## Before you deploy a fork

1. Change `name`, `short_name` and `description` in `public/manifest.webmanifest`, the `<title>` in `index.html`, and
   the app name in the interface.
2. Replace every file in `public/icons/`.
3. Set `VITE_SOURCE_URL` to your own public repository (AGPL-3.0 §13 requires it for a modified version used over a
   network), and set `VITE_DONATE_URL` to your own link or leave it empty. See `.env.example`.

Questions or permission requests: open an issue at https://github.com/protocolo-mascotas-argentina/app/issues.
