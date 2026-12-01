<div align="center">

# 🎧 RetroSound Records

**La musique au rythme de vos envies.**

Une plateforme musicale à l'esprit vintage : on y importe ses morceaux, on les écoute,
on les partage… et on compose ses propres mix directement dans le navigateur.

Projet Angular + Node.js réalisé en binôme par **Salima Mazaev** et **Biljana Djordjevic**
(M1 MIAGE, 2026-2027).

![Angular 22](https://img.shields.io/badge/Angular-22-DD0031?logo=angular&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express%205-339933?logo=nodedotjs&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)

[![Vidéo de présentation sur YouTube](https://img.shields.io/badge/Vidéo%20de%20présentation-YouTube-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://www.youtube.com/watch?v=YGrsmQUsVKI)

**[Découvrir RetroSound Records en vidéo](https://www.youtube.com/watch?v=YGrsmQUsVKI)**

</div>

![Bibliothèque de RetroSound, avec le lecteur en cours d'écoute](docs/captures/bibliotheque.jpg)

---

## Sommaire

[Le projet](#le-projet-en-bref) · [Fonctionnalités](#-ce-qui-rend-retrosound-original) · [Sécurité des imports](#sécurité-des-imports) · [Architecture et API](#architecture-et-api) · [Installation](#lancer-le-projet) · [Documentation](#documentation)

## Le projet en bref

RetroSound Records réunit trois choses qu'on trouve rarement ensemble :

1. **une bibliothèque musicale personnelle**, qui analyse chaque son importé ;
2. **un studio de création multipiste**, pour mixer plusieurs pistes et publier le résultat ;
3. **un petit réseau social autour de la musique** : découverte, favoris, playlists à
   plusieurs, abonnements et fil d'activité.

Le tout dans une identité visuelle inspirée des disquaires et des vinyles : tons bruns,
typographies rétro, pochettes en forme de disque. Le thème sombre est proposé par défaut,
et un thème clair est disponible.

---

## ✨ Ce qui rend RetroSound original

### 1. Chaque son est analysé dans le navigateur, avant même d'être envoyé

À l'import, le navigateur décode le fichier audio et calcule lui-même :

- **le tempo (BPM)**, en détectant les attaques du signal et leur régularité ;
- **la tonalité** (par exemple « La mineur »), grâce à une transformée de Fourier
  comparée aux profils des gammes majeures et mineures ;
- **la forme d'onde**, affichée dans le lecteur.

Aucun service externe d'analyse musicale n'est utilisé : tout le calcul est fait côté client, en TypeScript avec la Web Audio API. Le serveur contrôle les valeurs de BPM, de tonalité et les 128 points de la forme d'onde.
Ces informations servent ensuite à classer, filtrer et suggérer des morceaux.

### 2. Un vrai studio multipiste… sans logiciel à installer

![Studio multipiste : deux pistes avec leur forme d'onde sur la timeline](docs/captures/studio.jpg)

Le studio permet de créer un mix à partir de **quatre pistes au maximum**, prises dans la
bibliothèque ou importées en MP3 :

- les pistes sont placées et **découpées sur une timeline** qui affiche leur forme d'onde ;
- chaque piste peut être renommée, déplacée et mise en sourdine, et possède son **volume**, un **égaliseur** (basses et aigus), des **fondus**
  d'entrée et de sortie, de l'**écho** et de la **réverbération** ;
- le mix s'écoute en direct, puis s'**exporte en fichier audio** (WAV).

Le moteur repose entièrement sur la **Web Audio API** : le rendu final est calculé hors
ligne (`OfflineAudioContext`), puis encodé en WAV dans le navigateur. Les projets sont
enregistrés sur le compte et restent privés tant que leur créateur ne les publie pas.
La timeline dispose d'un zoom, d'une tête de lecture et de commandes au clavier. Une protection prévient la sortie de l'éditeur avec des modifications non enregistrées.

### 3. Des créations publiées, reconstruites dans le navigateur

Une création publique apparaît dans la page Découvrir. Pour l'écouter, un membre
connecté récupère **les réglages du projet** et le son de chaque piste autorisée.
Le mix est ensuite **reconstruit dans son navigateur**, avec le même moteur que le studio.

L'API retire les identifiants internes des sources et expose le son par identifiant de
clip. Une source appartenant à un autre utilisateur doit être publique ; si elle ne
l'est plus, elle n'est plus diffusée par cette route et le moteur ignore la piste
indisponible. Les sources appartenant au créateur peuvent être diffusées dans sa création
publique, même si leur visibilité individuelle est privée.

La publication rend donc les sons utilisés accessibles dans le contexte du mix :
ce mécanisme protège les références internes, mais ne constitue pas un dispositif DRM
empêchant la récupération des octets audio transmis.

### 4. Une visibilité contrôlée côté serveur

Chaque morceau peut être privé, réservé aux abonnés acceptés ou public. Les créations
du studio et les profils peuvent être privés ou publics. Un interrupteur permet de
modifier la visibilité. Le serveur applique les contrôles d'authentification,
de propriété et de visibilité selon les routes, notamment pour la lecture des morceaux,
les favoris et les modifications. Un morceau privé peut être partagé explicitement,
puis son accès révoqué. La visibilité du profil et les blocages interviennent dans
les règles de lecture des morceaux de bibliothèque.

Les contenus dits publics sont accessibles aux membres connectés de la plateforme.
Le studio applique ses propres règles de diffusion, décrites ci-dessus.

### 5. Découvrir et partager à plusieurs

![Page Découvrir : contenus populaires et playlists collaboratives](docs/captures/decouvrir.jpg)

- **Découvrir** présente les contenus publics de la communauté en carrousels :
  *les plus populaires* (classés par nombre de favoris) et *les dernières publications*.
  On peut y filtrer par type (MP3, Studio, Playlists) et chercher un titre, un artiste ou
  une personne. Dans Découvrir, le compteur de favoris est masqué lorsqu'il est inférieur à cinq.
- **Les playlists collaboratives** : on invite des amis, ou on rejoint une playlist
  ouverte, pour la construire à plusieurs.
- **Les suggestions de playlist** proposent des morceaux du même genre ou de la même
  tonalité que ceux déjà présents, grâce à l'analyse audio.
- Les playlists disposent d'un nom, d'une description, d'une pochette et d'une visibilité publique ou privée. Le propriétaire gère les invitations et les membres.

### 6. Un lecteur qui se souvient de vous

Le lecteur suit l'utilisateur sur tout le site. Il propose la lecture, la vitesse,
le volume, la répétition, une file d'attente et la forme d'onde. Surtout, il **reprend
un morceau là où l'écoute s'était arrêtée**, grâce à l'historique d'écoute privé.

---

![Gestion des playlists](docs/captures/playlists.jpg)

## Les autres fonctionnalités

| | |
|---|---|
| 👤 **Comptes et profils** | Inscription, connexion, vérification e-mail et mot de passe oublié (SMTP configuré). Profil avec photo, biographie et publications, public ou privé ; modification et suppression du compte. |
| 📚 **Bibliothèque** | Import MP3, WAV, OGG ou M4A avec pochette, édition et suppression des morceaux personnels. Recherche, pagination, tri et filtres par format, date, BPM, tonalité, genre, accordage, niveau ou favoris. |
| ❤️ **Favoris et historique** | Morceaux et créations favoris regroupés, visibilité des favoris de morceaux, historique privé consultable et effaçable, reprise de lecture. |
| 🤝 **Communauté** | Recherche de membres, abonnements, demandes acceptées/refusées, blocage et déblocage, fil d'activité filtrable et notifications (publications, abonnés, invitations). |
| 📱 **Interface** | Thème sombre ou clair, mémorisé. Site adapté au mobile et à la tablette. Navigation au clavier. |

<p align="center">
  <img src="docs/captures/profil-clair.jpg" alt="Profil en thème clair" width="68%" />
  <img src="docs/captures/mobile.jpg" alt="Page Découvrir sur mobile" width="26%" />
</p>

---

## Sous le capot

| Partie | Technologies |
|---|---|
| **Frontend** | Angular 22 : composants standalone, Signals, Reactive Forms, RxJS, chargement différé de Découvrir et du Studio |
| **Audio** | Web Audio API : analyse (BPM, tonalité), moteur du studio, rendu hors ligne et export WAV |
| **Backend** | Node.js, Express 5 |
| **Données** | MongoDB Atlas avec Mongoose. Les fichiers audio sont stockés dans **GridFS**. |
| **Sécurité** | Authentification JWT, session renouvelée par un cookie HttpOnly à rotation, mots de passe hachés avec bcrypt, contrôles d'accès côté serveur selon les ressources |
| **Fichiers** | Contrôle du format et de la taille des fichiers, envoi des gros fichiers par morceaux avec reprise possible, analyse antivirus ClamAV configurable |
| **Tests** | Suites de tests côté API (`node --test`) et côté interface (Vitest) |

---

## Sécurité des imports

L'import est traité comme une donnée non fiable : le navigateur facilite la validation
et le serveur effectue ses propres contrôles avant le stockage définitif.

| Contrôle | Mise en œuvre |
|---|---|
| Formats audio | MP3, WAV, OGG, M4A pour la bibliothèque ; MP3 pour les imports directs dans le studio. Liste de types MIME autorisés côté serveur. |
| Taille maximale | 25 Mio par fichier audio ; pochettes et avatars limités à 2 Mio. |
| Analyse locale | Décodage avec la Web Audio API avant l'import dans la bibliothèque ; refus côté interface si l'analyse échoue. Validation serveur du BPM, de la tonalité, de la forme d'onde et des métadonnées. |
| Pochettes | JPEG, PNG ou WebP ; contrôle des premiers octets (signature binaire) en plus du type MIME annoncé. |
| Import avec reprise | Sessions isolées par utilisateur, blocs de 5 Mio, validation des index et tailles, reprise des blocs manquants et expiration après 24 h d'inactivité du répertoire de session. |
| Stockage | Noms techniques aléatoires, fichiers audio définitifs dans MongoDB GridFS, nettoyage des fichiers temporaires et orphelins dans les parcours prévus. |
| Antivirus | ClamAV analyse l'audio reconstitué avant son stockage. Si activé, un fichier détecté comme infecté est refusé (HTTP 422) ; une analyse indisponible ou impossible entraîne un refus (HTTP 503). |

L'antivirus est configurable via `CLAMAV_ENABLED`. Il est activé par défaut avec
`NODE_ENV=production`, sauf désactivation explicite. Il nécessite ClamAV et l'accès
à `clamscan` (ou au chemin configuré par `CLAMSCAN_PATH`).

**Limites :** la vérification des signatures binaires est implémentée pour les pochettes ;
la validation serveur des formats audio et des avatars repose notamment sur le MIME
déclaré, qui ne constitue pas une preuve du contenu réel. Le décodage client n'est pas
une frontière de sécurité. ClamAV apporte une protection complémentaire, pas une garantie absolue.

### Authentification et confidentialité

- Les mots de passe sont hachés avec bcrypt (coût 10), jamais stockés en clair.
- Le jeton d'accès JWT expire au bout de 2 heures ; il est conservé dans
  `sessionStorage` côté Angular. Le renouvellement repose sur un cookie
  `HttpOnly`, `SameSite=Lax`, `Secure` en production, avec rotation du jeton
  et une durée de 30 jours pour chaque jeton de renouvellement.
- Les jetons de renouvellement et d'action e-mail sont enregistrés sous forme
  d'empreintes SHA-256. Les liens de vérification et de réinitialisation expirent après
  une heure. La déconnexion révoque les jetons concernés.
- Les routes protégées vérifient les identifiants et les autorisations côté Express ;
  les guards Angular et l'intercepteur HTTP complètent le parcours côté interface.
- Les identifiants MongoDB, le secret JWT et les paramètres SMTP restent dans
  `backend/.env`, exclu du versionnement.

> **Périmètre pédagogique :** avant un déploiement public, il faut notamment rendre
> obligatoire un secret JWT robuste, restreindre les origines CORS (actuellement
> permissives), supprimer ou désactiver le compte de démonstration automatique
> et renforcer la validation serveur des fichiers audio et des avatars.
> L'application n'a pas fait l'objet d'un audit de sécurité exhaustif.

## Architecture et API

```mermaid
flowchart LR
    U["Navigateur / Angular 22"] -->|"HTTP / JSON / fichiers"| A["API REST Node.js / Express"]
    U --- W["Web Audio API : analyse, lecture et mix"]
    A --> M["MongoDB Atlas / Mongoose"]
    A --> G["GridFS : audio"]
    A --> C["ClamAV : analyse des imports"]
    A --> S["SMTP / Nodemailer : e-mails"]
```

| API / service | Rôle |
|---|---|
| **API REST RetroSound** | API développée pour le projet : authentification, bibliothèque, profils, communauté, playlists, historique, favoris, studio et découverte. |
| **Web Audio API** | API native du navigateur : décodage, estimation du tempo et de la tonalité, forme d'onde, effets audio, rendu hors ligne et export WAV. |
| **MongoDB Atlas / GridFS** | Persistance des comptes, métadonnées, relations et projets ; stockage et lecture en flux des fichiers audio. |
| **SMTP via Nodemailer** | Envoi des liens de confirmation et de réinitialisation lorsque le service de messagerie est configuré. |
| **ClamAV** | Analyse antivirus locale du backend ; aucune API d'analyse musicale tierce n'est nécessaire. |
| **Google Fonts** | Chargement des polices DM Sans, Lobster et Playfair Display pour l'identité visuelle. |

### Principales familles de routes REST

| Famille | Exemples de routes |
|---|---|
| Santé et session | `/api/health`, `/api/auth/login`, `/api/auth/refresh` |
| Comptes et communauté | `/api/users/me`, `/api/friends`, `/api/notifications`, `/api/activity` |
| Bibliothèque et imports | `/api/tracks`, `/api/library/:trackId`, `/api/uploads/resumable` |
| Playlists | `/api/playlists`, `/api/playlists/:id/members`, `/api/playlists/:id/suggestions` |
| Historique et favoris | `/api/history`, `/api/favorites`, `/api/favorites/studio` |
| Studio et découverte | `/api/studio/projects`, `/api/studio/uploads`, `/api/discover` |

Le détail des méthodes HTTP, paramètres et réponses figure dans le
[contrat API](API_CONTRACT.md).

### Organisation du dépôt

```text
backend/
  src/                 API Express, modèles Mongoose et services
  test/                Tests backend
  scripts/             Préparation de comptes de démonstration
  .env.example         Modèle de configuration locale
frontend-starter/
  src/app/components/  Pages et composants Angular
  src/app/shared/      Services, modèles, guards et moteur audio
  fichiers-audio-de-test/
docs/captures/         Captures de l'application
```

## Lancer le projet

Prérequis : **Node.js 22.22.3+ (branche 22), 24.15.0+ (branche 24) ou 26+**
(selon les versions Angular verrouillées dans le projet), npm et une base
**MongoDB Atlas** (voir [ATLAS_SETUP.md](ATLAS_SETUP.md)).

**1. L'API** (port 3000)

```bash
cd backend
cp .env.example .env   # renseigner l'URI MongoDB Atlas et le secret JWT
npm ci
npm start
```

**2. Le site** (port 4200), dans un autre terminal

```bash
cd frontend-starter
npm ci
npm start
```

Le site est ensuite disponible sur <http://localhost:4200>.
Compte de démonstration local : `demo@example.com` / `Demo1234!` (créé automatiquement au démarrage). Ne pas utiliser ce compte ni une base contenant des données réelles pour un déploiement public.

L'API répond sur <http://localhost:3000/api/health>. Angular utilise le proxy de développement pour les requêtes `/api`.

Pour activer les e-mails, renseigner les variables `MAIL_*` et `FRONTEND_BASE_URL` du fichier `.env`. Les variables ClamAV sont documentées dans `backend/.env.example`.

**Lancer les tests et compiler le frontend**

```bash
# Depuis la racine du dépôt :
(cd backend && npm test)
(cd frontend-starter && npm test)
(cd frontend-starter && npm run build)
```

---

## Documentation

- [API_CONTRACT.md](API_CONTRACT.md) : toutes les routes de l'API et les formats échangés
- [ROADMAP.md](ROADMAP.md) : avancement et fonctionnalités prévues
- [REPORT.md](REPORT.md) : rapport des premiers jalons du projet (historique)
- [ATLAS_SETUP.md](ATLAS_SETUP.md) : configuration de MongoDB Atlas

## Auteures

| Salima Mazaev | Biljana Djordjevic |
|---|---|
| M1 MIAGE | M1 MIAGE |

Projet réalisé en binôme dans le cadre des TP 4, 5 et 6 — année universitaire 2026-2027.

---

<div align="center">

**RetroSound Records** · Salima Mazaev & Biljana Djordjevic · M1 MIAGE 2026-2027

*Écoutez · Collectionnez · Créez*

</div>
