# Contrat HTTP

Base : `/api`. Sauf inscription et connexion, envoyer `Authorization: Bearer <token>`.

Le contrat HTTP ne dépend pas du choix de persistance : le backend fourni utilise Mongoose et MongoDB. MongoDB conserve les utilisateurs et métadonnées. Les octets des fichiers audio sont stockés dans GridFS, dans la même base, afin qu’ils restent disponibles depuis chaque instance du serveur. Les anciens fichiers locaux sont migrés vers GridFS au démarrage lorsqu’ils sont encore présents dans `backend/data/uploads`.

| Méthode | Route | Requête | Réponse principale |
|---|---|---|---|
| GET | `/health` | - | `{ "status": "ok" }` |
| POST | `/auth/register` | `{name,email,password}` | `201 {token,user}` |
| POST | `/auth/login` | `{email,password}` | `200 {token,user}` |
| POST | `/auth/logout` | JWT | `204` |
| GET | `/users/me` | JWT | `200 User` |
| PUT | `/users/me` | `{name}` + JWT | `200 User` |
| PUT | `/users/me/profile` | JWT, `{name,bio}` | `200 User` ; bio limitée à 500 caractères |
| PUT | `/users/me/avatar` | JWT, multipart `avatar` | `200 User` ; image JPEG, PNG ou WebP, 2 Mo max, stockée dans MongoDB |
| GET | `/users/me/avatar` | JWT | flux image privé ; `404` si aucune image |
| DELETE | `/users/me/avatar` | JWT | `200 User` |
| GET | `/tracks?page=1&limit=5` | JWT | `Page<Track>` |
| POST | `/tracks` | JWT, multipart : `audio`, `title`, `bpm?`, `key?`, `waveform`, `tuning?`, `genre?`, `level?` | `201 Track` ; le navigateur analyse le son avant l’envoi, les valeurs BPM/tonalité saisies manuellement restent prioritaires |
| PUT | `/tracks/:id` | JWT, un ou plusieurs champs parmi `{bpm,key,waveform,tuning,genre,level}` | `200 Track` mis à jour |
| GET | `/tracks/:id/audio` | JWT | flux audio |
| DELETE | `/tracks/:id` | JWT, piste appartenant à l'utilisateur | `204` ; supprime les métadonnées MongoDB et le fichier audio de GridFS (ou le fichier disque historique) |
| GET | `/playlists` | JWT | `200 Playlist[]` appartenant à l'utilisateur |
| POST | `/playlists` | JWT, `{name}` | `201 Playlist` |
| PUT | `/playlists/:id/tracks` | JWT, `{trackId,action}` (`add` ou `remove`) | `200 Playlist` |
| DELETE | `/playlists/:id` | JWT | `204` |
| GET | `/favorites` | JWT | `200 Track[]` liste des musiques favorites de l'utilisateur avec `favoritedAt` |
| GET | `/favorites/ids` | JWT | `200 string[]` identifiants des musiques favorites |
| POST | `/favorites/:trackId` | JWT | `201 Favorite` ajoute la musique aux favoris |
| DELETE | `/favorites/:trackId` | JWT | `204` retire la musique des favoris |
| GET | `/studio/projects` | JWT | `200 StudioProjectSummary[]` projets de l'utilisateur, du plus récent au plus ancien |
| POST | `/studio/projects` | JWT, `{name}` (1–80 caractères) | `201 StudioProject` vide, privé, appartenant à l'utilisateur |
| GET | `/studio/projects/:id` | JWT | `200 StudioProject` ; `404` si absent ou appartenant à un autre utilisateur |
| PUT | `/studio/projects/:id` | JWT, un ou plusieurs champs parmi `{name, bpm, tracks}` | `200 StudioProject` ; `tracks` remplace la liste complète des pistes (4 maximum) |
| DELETE | `/studio/projects/:id` | JWT | `204` ; supprime aussi les imports MP3 que plus aucun projet n'utilise |
| POST | `/studio/uploads` | JWT, multipart `audio` (MP3 uniquement, 25 Mo max) | `201 StudioUpload` ; fichier privé stocké dans GridFS, absent de la bibliothèque |
| GET | `/studio/uploads/:id/audio` | JWT, import appartenant à l'utilisateur | flux `audio/mpeg` ; `404` sinon |

### Studio multipiste

Les projets sont privés : chaque route filtre sur l'utilisateur du JWT et répond `404` pour un projet ou un import d'un autre utilisateur. Les fichiers audio d'origine ne sont jamais modifiés : un projet ne stocke que des réglages, et l'écoute comme l'export du mix (WAV) sont calculés dans le navigateur.

`StudioProjectSummary` : `{id, name, bpm, trackCount, createdAt, updatedAt}`. `StudioProject` : `{id, name, bpm, tracks, createdAt, updatedAt}`. `StudioUpload` : `{id, name, originalName, mimeType, size, createdAt}`.

Chaque élément de `tracks` (durées en millisecondes) :

| Champ | Type | Règle |
|---|---|---|
| `clipId` | string | 1–64 caractères, unique dans le projet |
| `source` | `library` \| `upload` | origine du son |
| `libraryTrackId` | string \| null | obligatoire si `library` : piste possédée par l'utilisateur ou dans ses favoris |
| `uploadId` | string \| null | obligatoire si `upload` : import MP3 de l'utilisateur |
| `name` | string | 1–80 caractères |
| `offsetMs` | number | position sur la timeline, 0–3 600 000 |
| `startTrimMs`, `endTrimMs` | number, number \| null | portion conservée du fichier ; `endTrimMs` > `startTrimMs`, `null` = fin du fichier |
| `volume` | number | 0–2 (1 = volume d'origine) |
| `muted` | boolean | sourdine |
| `effects.bass`, `effects.treble` | number | −12 à +12 dB |
| `effects.echo` | `{enabled, delay, feedback}` | délai 0,01–2 s, répétitions 0–0,9 |
| `effects.reverb` | `{enabled, mix}` | dosage 0–1 |
| `effects.fadeIn`, `effects.fadeOut` | number | 0–30 000 |

Erreurs du studio : `400` nom, piste ou réglage invalide, plus de 4 pistes, fichier absent ou non MP3, fichier trop volumineux ; `401` JWT absent ou invalide ; `404` projet, piste de bibliothèque ou import inconnu ou non autorisé.

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. Un objet `Track` inclut `bpm` (20–300 ou `null`), `key`, `waveform` (128 amplitudes entre 0 et 1), `tuning`, `genre` et `level`. Le navigateur analyse localement l’audio décodé avant son upload ; les octets audio ne sont pas envoyés à un service tiers pour cette analyse. BPM et tonalité peuvent être corrigés manuellement. La forme d’onde n’est affichée que si l’utilisateur ouvre sa visualisation depuis le lecteur. Les pistes plus anciennes sans analyse conservent une forme d’onde vide. Formats audio acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum. Les filtres de format, date, BPM, tonalité, accordage, genre, niveau, favoris et tri s'appliquent aux pistes de la page courante.

`User` inclut `bio` et `hasProfileImage`, sans exposer les octets de la photo ni le mot de passe. La photo est enregistrée comme donnée binaire et son type MIME dans le document utilisateur MongoDB. Une `Playlist` privée inclut `id`, `name`, `trackIds` et `createdAt`.

Erreurs courantes : `400` validation, `401` authentification, `404` ressource ou piste absente/non autorisée, `409` email déjà utilisé. La suppression renvoie `500` si le serveur ne peut pas effacer le fichier audio de GridFS ou disque.

`POST /auth/logout` exige un JWT valide, sans corps de requête. Le serveur
enregistre son empreinte jusqu'à son expiration afin de refuser son utilisation
ultérieure. La réponse est `204` sans corps ; un JWT absent, invalide, expiré
ou déjà révoqué reçoit `401`.
