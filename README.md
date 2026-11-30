<div align="center">

# 🎧 RetroSound Records

**La musique au rythme de vos envies.**

Une plateforme musicale à l'esprit vintage : on y importe ses morceaux, on les écoute,
on les partage… et on compose ses propres mix directement dans le navigateur.

Projet Angular + Node.js réalisé en binôme par **Salima Mazaev** et **Biljana Djordjevic**
(M1 MIAGE, 2026-2027).

🎬 **[Voir la vidéo de présentation du site](LIEN_DE_LA_VIDEO)**

</div>

![Bibliothèque de RetroSound, avec le lecteur en cours d'écoute](docs/captures/bibliotheque.jpg)

---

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

Aucun service externe n'est utilisé : tout le calcul est fait côté client, en TypeScript.
Ces informations servent ensuite à classer, filtrer et suggérer des morceaux.

### 2. Un vrai studio multipiste… sans logiciel à installer

![Studio multipiste : deux pistes avec leur forme d'onde sur la timeline](docs/captures/studio.jpg)

Le studio permet de créer un mix à partir de **quatre pistes au maximum**, prises dans la
bibliothèque ou importées en MP3 :

- les pistes sont placées et **découpées sur une timeline** qui affiche leur forme d'onde ;
- chaque piste a son **volume**, un **égaliseur** (basses et aigus), des **fondus**
  d'entrée et de sortie, de l'**écho** et de la **réverbération** ;
- le mix s'écoute en direct, puis s'**exporte en fichier audio** (WAV).

Le moteur repose entièrement sur la **Web Audio API** : le rendu final est calculé hors
ligne (`OfflineAudioContext`), puis encodé en WAV dans le navigateur. Les projets sont
enregistrés sur le compte et restent privés tant que leur créateur ne les publie pas.

### 3. Des créations écoutables par tous, sans jamais exposer les fichiers d'origine

Une création publiée apparaît dans la page Découvrir. Pour l'écouter, le serveur ne
transmet que **les réglages du projet** et le son de chaque piste. Le mix est ensuite
**reconstruit dans le navigateur de l'auditeur**, avec le même moteur que le studio.
Les identifiants des morceaux d'origine ne sont jamais révélés.
Si une source devient privée, elle disparaît simplement du mix.

### 4. Une visibilité vraiment contrôlée, vérifiée côté serveur

Chaque morceau peut être **privé**, **réservé aux abonnés acceptés** ou **public**. Chaque
création du studio peut être **privée** ou **publique**. Un interrupteur permet de passer
d'un état à l'autre. Ces règles ne sont pas un simple filtre d'affichage : **l'API les
vérifie à chaque requête**, qu'il s'agisse de lister, de lire un fichier audio ou d'ajouter
un favori. Un contenu privé reste donc inaccessible, même en appelant l'API directement.

### 5. Découvrir et partager à plusieurs

![Page Découvrir : contenus populaires et playlists collaboratives](docs/captures/decouvrir.jpg)

- **Découvrir** présente les contenus publics de la communauté en carrousels :
  *les plus populaires* (classés par nombre de favoris) et *les dernières publications*.
  On peut y filtrer par type (MP3, Studio, Playlists) et chercher un titre, un artiste ou
  une personne.
- **Les playlists collaboratives** : on invite des amis, ou on rejoint une playlist
  ouverte, pour la construire à plusieurs.
- **Les suggestions de playlist** proposent des morceaux du même genre ou de la même
  tonalité que ceux déjà présents, grâce à l'analyse audio.

### 6. Un lecteur qui se souvient de vous

Le lecteur suit l'utilisateur sur tout le site. Il propose la lecture, la vitesse,
le volume, la répétition, une file d'attente et la forme d'onde. Surtout, il **reprend
un morceau là où l'écoute s'était arrêtée**, grâce à l'historique d'écoute privé.

---

## Les autres fonctionnalités

| | |
|---|---|
| 👤 **Comptes et profils** | Inscription, connexion, vérification de l'adresse e-mail, mot de passe oublié. Profil avec photo, biographie et publications, public ou privé (avec demandes d'abonnement). |
| 📚 **Bibliothèque** | Import MP3, WAV, OGG ou M4A avec pochette, recherche, filtres, tri, infos musicales (genre, accordage, niveau). |
| ❤️ **Favoris et historique** | Les coups de cœur (morceaux et créations) regroupés au même endroit, et l'historique de ses écoutes. |
| 🤝 **Communauté** | Abonnements, fil d'activité des comptes suivis, notifications (nouveaux abonnés, invitations, demandes). |
| 📱 **Interface** | Thème sombre ou clair, mémorisé. Site adapté au mobile et à la tablette. Navigation au clavier. |

<p align="center">
  <img src="docs/captures/profil-clair.jpg" alt="Profil en thème clair" width="68%" />
  <img src="docs/captures/mobile.jpg" alt="Page Découvrir sur mobile" width="26%" />
</p>

---

## Sous le capot

| Partie | Technologies |
|---|---|
| **Frontend** | Angular 22 : composants standalone, Signals, Reactive Forms, routes chargées à la demande |
| **Audio** | Web Audio API : analyse (BPM, tonalité), moteur du studio, rendu hors ligne et export WAV |
| **Backend** | Node.js, Express 5 |
| **Données** | MongoDB Atlas avec Mongoose. Les fichiers audio sont stockés dans **GridFS**. |
| **Sécurité** | Authentification JWT, session renouvelée par un cookie HttpOnly à rotation, mots de passe hachés avec bcrypt, contrôle d'accès à chaque route |
| **Fichiers** | Contrôle du format et de la taille des fichiers, envoi des gros fichiers par morceaux avec reprise possible, analyse antivirus ClamAV (optionnelle) |
| **Tests** | Plus de 100 tests côté API (`node --test`) et plus de 100 côté interface (Vitest) |

---

## Lancer le projet

Prérequis : **Node.js 22** ou plus récent, et une base **MongoDB Atlas**
(voir [ATLAS_SETUP.md](ATLAS_SETUP.md)).

**1. L'API** (port 3000)

```bash
cd backend
cp .env.example .env   # renseigner l'URI MongoDB Atlas et le secret JWT
npm install
npm start
```

**2. Le site** (port 4200), dans un autre terminal

```bash
cd frontend-starter
npm install
npm start
```

Le site est ensuite disponible sur <http://localhost:4200>.
Compte de démonstration : `demo@example.com` / `Demo1234!`.

**Lancer les tests**

```bash
cd backend && npm test
cd frontend-starter && npm test
```

---

## Documentation

- [API_CONTRACT.md](API_CONTRACT.md) : toutes les routes de l'API et les formats échangés
- [ROADMAP.md](ROADMAP.md) : avancement et fonctionnalités prévues
- [REPORT.md](REPORT.md) : rapport du projet

---

<div align="center">

**RetroSound Records** · Salima Mazaev & Biljana Djordjevic · M1 MIAGE 2026-2027

*Écoutez · Collectionnez · Créez*

</div>
