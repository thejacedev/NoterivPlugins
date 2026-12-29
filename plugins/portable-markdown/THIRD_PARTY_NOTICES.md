# Notices tierces

## pmd-web

Le code de `vendor/pmd.js` provient de [portable-markdown/pmd-web](https://github.com/portable-markdown/pmd-web). Il est adapté dans `main.js` pour supprimer les exports de modules ES et exposer le moteur au chargeur CommonJS de Noteriv.

License : MIT. Copyright (c) 2026 Gianluca Esposito.

Le texte complet figure dans `vendor/LICENSE-pmd-web.txt` et dans un commentaire de `main.js`, car Noteriv ne télécharge pas les fichiers de notices séparés.

## pmd-rs et pmd.wasm

Le moteur WebAssembly compilé par `build-pmd-wasm.sh` provient de [portable-markdown/pmd-rs](https://github.com/portable-markdown/pmd-rs), via le sous-module de `pmd-web`.

License : MIT. Copyright (c) 2026 Gianluca Esposito.

Le texte complet figure dans `vendor/LICENSE-pmd-rs.txt` et dans un commentaire de `main.js`, car Noteriv ne télécharge pas les fichiers de notices séparés.

## Spécification Portable Markdown

La structure et les exemples de test s’appuient sur [portable-markdown/spec](https://github.com/portable-markdown/spec), publié sous licence MIT. Le fichier `tests/minimal.pmd` est l’exemple minimal officiel.

## Noto Serif et Noto Sans Mono

Les cinq fichiers `serif-regular.ttf`, `serif-italic.ttf`, `serif-bold.ttf`, `serif-bold-italic.ttf` et `mono-regular.ttf` proviennent du répertoire [`crates/pmd-compile/fonts`](https://github.com/portable-markdown/pmd-rs/tree/main/crates/pmd-compile/fonts) de `pmd-rs`.

Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic). Ces polices sont distribuées sous **SIL Open Font License 1.1**, et non sous licence MIT. Le texte complet figure dans `vendor/fonts/OFL.txt` et est également inclus dans le commentaire de licence de `main.js` lorsqu’elles sont intégrées.

Le script de build copie ces fichiers depuis la compilation officielle, puis `build.js` les incorpore en Base64 dans `main.js`. Les documents PMD générés avec cette mise en page contiennent le style et les polices nécessaires à leur restitution autonome. Conformément à l’OFL, cette licence des polices ne s’applique pas aux documents créés avec elles.

Les autres polices éventuellement incorporées dans des documents PMD par leurs auteurs conservent leurs propres licences.
