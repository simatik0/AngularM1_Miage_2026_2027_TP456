# RetroSound Records

RetroSound Records est une plateforme musicale en construction, pensée autour
des collections de morceaux et du partage entre mélomanes. Le prototype actuel
permet de gérer un compte, importer des fichiers audio privés, les écouter et
les organiser en playlists.

Les prochaines étapes prévues sont la découverte et la recherche de fichiers
publics, puis le partage privé entre amis avec contrôle des accès. Ces fonctions
ne sont pas encore implémentées.

## Prérequis

- Node.js 22 ou plus récent ;
- un compte MongoDB Atlas par binôme ;
- Git et un navigateur récent.
- Un IDE de qualité
- Recommandé : un abonnement à un 

Consulter [ATLAS_SETUP.md](ATLAS_SETUP.md) pour configurer MongoDB Atlas.

## Démarrer le backend

```bash
cd backend
cp .env.example .env
```

Renseigner dans `.env` l’URI MongoDB Atlas et le secret JWT. Ne jamais publier
ce fichier ni copier un secret dans le code Angular.

```bash
npm install
npm start
```

Le backend écoute normalement sur `http://localhost:3000`.

## Démarrer le frontend

Dans un autre terminal :

```bash
cd frontend-starter
npm install
npm start
```

Ouvrir `http://localhost:4200`. Le compte de démonstration est
`demo@example.com` / `Demo1234!`.

## Documentation

- [API_CONTRACT.md](API_CONTRACT.md) : routes, authentification et formats échangés ;
- [ROADMAP.md](ROADMAP.md) : état d'avancement, jalons, fonctionnalités prévues et découpage en Pull Requests ;
- [ATLAS_SETUP.md](ATLAS_SETUP.md) : configuration de MongoDB Atlas ;
- [CONSEILS_POUR_UTIISER_ASSISTANT_AI.md](CONSEILS_POUR_UTIISER_ASSISTANT_AI.md) : utiliser correctement un assistant IA, quel que soit l’outil choisi.

Le backend contient également ses propres consignes pour les assistants :
[`backend/AGENTS.md`](backend/AGENTS.md), [`backend/CLAUDE.md`](backend/CLAUDE.md),
[`backend/GEMINI.md`](backend/GEMINI.md) et
[`backend/best-practices.md`](backend/best-practices.md). Elles couvrent
Node.js, Express, Mongoose, MongoDB, l’authentification, Multer, les uploads,
les logs et les tests.

Les fichiers audio présents dans `frontend-starter/fichiers-audio-de-test/` sont
des fixtures fournies pour les essais. Aucun fichier uploadé, dossier de dépendances (`node_modules`), fichier `.env`
ou identifiant local n’est inclus.
