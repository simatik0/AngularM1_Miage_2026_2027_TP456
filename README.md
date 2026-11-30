# RetroSound Records

Projet Angular + Node.js réalisé en binôme par **Salima Mazaev** et **Biljana Djordjevic**.

🎬 **Vidéo de présentation du site :** [voir la vidéo](LIEN_DE_LA_VIDEO)

## Le projet

RetroSound Records est une plateforme musicale à l'esprit vintage. Chaque membre
importe ses morceaux, les écoute, les organise en playlists et les partage avec
les autres mélomanes. Le site mélange une bibliothèque musicale personnelle, un
petit réseau social autour de la musique et un studio pour créer ses propres mix.

**Stack :** Angular (frontend), Node.js / Express (API), MongoDB Atlas avec
GridFS pour les fichiers audio, authentification JWT.

## Fonctionnalités principales

- **Comptes et profils** : inscription, connexion, profil avec photo, biographie,
  grille des morceaux, et choix entre un profil public ou privé.
- **Bibliothèque** : import de fichiers audio (MP3, WAV, OGG, M4A). Le navigateur
  analyse chaque fichier et détecte automatiquement son tempo (BPM) et sa
  tonalité. On peut aussi faire une recherche, filtrer, trier et compléter les
  infos musicales (genre, accordage, niveau).
- **Visibilité** : chaque morceau peut être privé, réservé aux abonnés ou public.
- **Lecteur audio** : lecture, pause, vitesse, volume, répétition, file
  d'attente, visualisation de la forme d'onde et reprise là où l'écoute s'était
  arrêtée.
- **Découvrir** : les morceaux, créations et playlists publics de la communauté,
  classés par popularité ou par date, avec une recherche de sons et de membres.
- **Playlists** : playlists personnelles ou collaboratives, publiques ou
  privées. On peut inviter des amis à ajouter des sons, et le site propose des
  suggestions pour compléter une playlist.
- **Favoris et historique** : les coups de cœur regroupés au même endroit, et un
  historique d'écoute privé.
- **Studio multipiste** : jusqu'à quatre pistes par projet, avec découpe,
  volume, égaliseur, fondus, écho, réverbération et export du mix.
- **Communauté** : abonnements (directs ou sur demande pour un profil privé),
  fil d'activité des comptes suivis et notifications.
- **Interface** : thème clair ou sombre, et un site adapté au mobile.

## Lancer le projet

Prérequis : Node.js 22 ou plus récent, et un compte MongoDB Atlas (voir
[ATLAS_SETUP.md](ATLAS_SETUP.md)).

**Backend**

```bash
cd backend
cp .env.example .env   # renseigner l'URI MongoDB Atlas et le secret JWT
npm install
npm start              # http://localhost:3000
```

**Frontend** (dans un autre terminal)

```bash
cd frontend-starter
npm install
npm start              # http://localhost:4200
```

Compte de démonstration : `demo@example.com` / `Demo1234!`.

## Documentation

- [API_CONTRACT.md](API_CONTRACT.md) : routes et formats échangés avec l'API
- [ROADMAP.md](ROADMAP.md) : avancement et fonctionnalités prévues
- [REPORT.md](REPORT.md) : rapport du projet
