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
| POST | `/tracks` | JWT, multipart : `audio`, `cover?`, `title`, `bpm?`, `key?`, `waveform`, `tuning?`, `genre?`, `level?` | `201 Track` ; `cover` est une pochette facultative (JPEG, PNG ou WebP, 2 Mo max) ; le navigateur analyse le son avant l’envoi, les valeurs BPM/tonalité saisies manuellement restent prioritaires |
| PUT | `/tracks/:id` | JWT, un ou plusieurs champs parmi `{bpm,key,waveform,tuning,genre,level,visibility}` | `200 Track` mis à jour ; `visibility` vaut `private` ou `public` (date de publication mise à jour) |
| GET | `/tracks/:id/cover` | JWT, piste de l'utilisateur ou piste publique | image de la pochette ; `404` si aucune pochette ou piste privée d'un autre utilisateur |
| PUT | `/tracks/:id/cover` | JWT, multipart `cover`, piste de l'utilisateur | `200 Track` avec `hasCover: true` ; remplace la pochette |
| DELETE | `/tracks/:id/cover` | JWT, piste de l'utilisateur | `200 Track` avec `hasCover: false` |
| GET | `/tracks/:id/audio` | JWT, piste de l'utilisateur ou piste publique | flux audio ; `404` pour la piste privée d'un autre utilisateur, même en favori |
| DELETE | `/tracks/:id` | JWT, piste appartenant à l'utilisateur | `204` ; supprime les métadonnées MongoDB et le fichier audio de GridFS (ou le fichier disque historique) |
| GET | `/playlists` | JWT | `200 Playlist[]` appartenant à l'utilisateur |
| POST | `/playlists` | JWT, `{name}` | `201 Playlist` |
| PUT | `/playlists/:id/tracks` | JWT, `{trackId,action}` (`add` ou `remove`) | `200 Playlist` |
| DELETE | `/playlists/:id` | JWT | `204` |
| GET | `/favorites` | JWT | `200 Track[]` liste des musiques favorites de l'utilisateur avec `favoritedAt` ; une piste devenue privée n'y apparaît plus (sauf pour son propriétaire) |
| GET | `/favorites/ids` | JWT | `200 string[]` identifiants des musiques favorites |
| POST | `/favorites/:trackId` | JWT, piste de l'utilisateur ou publique | `201 Favorite` ajoute la musique aux favoris (sans doublon) ; `404` si la piste est privée |
| DELETE | `/favorites/:trackId` | JWT | `204` retire la musique des favoris |
| GET | `/studio/projects` | JWT | `200 StudioProjectSummary[]` projets de l'utilisateur, du plus récent au plus ancien |
| POST | `/studio/projects` | JWT, `{name}` (1–80 caractères) | `201 StudioProject` vide, privé, appartenant à l'utilisateur |
| GET | `/studio/projects/:id` | JWT | `200 StudioProject` ; `404` si absent ou appartenant à un autre utilisateur |
| PUT | `/studio/projects/:id` | JWT, un ou plusieurs champs parmi `{name, bpm, visibility, tracks}` | `200 StudioProject` ; `tracks` remplace la liste complète des pistes (4 maximum) ; `400` si on publie un projet vide |
| GET | `/discover?type=all\|mp3\|studio&sort=recent\|popular&q=&limit=12` | JWT | `200 {items: DiscoverItem[], total}` contenus publics de tous les utilisateurs |
| GET | `/discover/studio/:id` | JWT, création publique ou à soi | `200 StudioProject` sans identifiants de sources, pour calculer le mix |
| GET | `/discover/studio/:id/clips/:clipId/audio` | JWT, création publique ou à soi | flux audio de la piste ; `404` si sa source est la piste privée d'un autre utilisateur |
| GET | `/favorites/studio` | JWT | `200 DiscoverItem[]` créations favorites encore visibles |
| POST | `/favorites/studio/:projectId` | JWT, création publique ou à soi | `201 StudioFavorite` (sans doublon) ; `404` sinon |
| DELETE | `/favorites/studio/:projectId` | JWT | `204` ; `404` si absent du favori |
| DELETE | `/studio/projects/:id` | JWT | `204` ; supprime aussi les imports MP3 que plus aucun projet n'utilise |
| POST | `/studio/uploads` | JWT, multipart `audio` (MP3 uniquement, 25 Mo max) | `201 StudioUpload` ; fichier privé stocké dans GridFS, absent de la bibliothèque |
| GET | `/studio/uploads/:id/audio` | JWT, import appartenant à l'utilisateur | flux `audio/mpeg` ; `404` sinon |

### Visibilité et page Découvrir

Les morceaux (`Track`) et les projets du studio ont un champ `visibility` (`private` par défaut, ou `public`) et `publishedAt` (date de la dernière publication, `null` si privé). Les morceaux enregistrés avant l'ajout de ce champ sont privés. Les imports MP3 du studio restent toujours privés.

Une ressource privée n'est visible que par son propriétaire : elle est exclue des requêtes MongoDB de `/discover`, n'est ni lisible ni ajoutable en favori par les autres, et disparaît de leurs favoris. Un projet ne peut être publié que s'il contient au moins une piste.

`GET /discover` : `type` filtre les morceaux (`mp3`, tous formats de la bibliothèque) ou les créations (`studio`) ; `q` (80 caractères max) cherche sans tenir compte de la casse dans le titre ou le nom de l'artiste ; `sort=popular` classe par nombre de favoris puis par date de publication, `sort=recent` par date de publication ; `limit` entre 1 et 50. `400` si un paramètre est invalide.

`DiscoverItem` : `{kind: "track"|"studio", id, title, creator: {id, name}, format ("MP3", "WAV"… ou "Studio"), mimeType, hasCover, trackCount, favoriteCount, isFavorite, isOwn, publishedAt, createdAt}`.

Une création publique s'écoute dans le navigateur : le mix est recalculé à partir des réglages et des sons de ses pistes, puis lu par le lecteur du site.

### Studio multipiste

Les projets sont privés : chaque route filtre sur l'utilisateur du JWT et répond `404` pour un projet ou un import d'un autre utilisateur. Les fichiers audio d'origine ne sont jamais modifiés : un projet ne stocke que des réglages, et l'écoute comme l'export du mix (WAV) sont calculés dans le navigateur.

`StudioProjectSummary` : `{id, name, bpm, visibility, publishedAt, trackCount, createdAt, updatedAt}`. `StudioProject` : `{id, name, bpm, visibility, publishedAt, tracks, createdAt, updatedAt}`. `StudioUpload` : `{id, name, originalName, mimeType, size, createdAt}`.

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

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. Un objet `Track` inclut `hasCover` (pochette présente ou non ; les octets de l'image ne sont jamais inclus), `bpm` (20–300 ou `null`), `key`, `waveform` (128 amplitudes entre 0 et 1), `tuning`, `genre` et `level`. Le navigateur analyse localement l’audio décodé avant son upload ; les octets audio ne sont pas envoyés à un service tiers pour cette analyse. BPM et tonalité peuvent être corrigés manuellement. La forme d’onde n’est affichée que si l’utilisateur ouvre sa visualisation depuis le lecteur. Les pistes plus anciennes sans analyse conservent une forme d’onde vide. Formats audio acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum. Les filtres de format, date, BPM, tonalité, accordage, genre, niveau, favoris et tri s'appliquent aux pistes de la page courante.

`User` inclut `bio` et `hasProfileImage`, sans exposer les octets de la photo ni le mot de passe. La photo est enregistrée comme donnée binaire et son type MIME dans le document utilisateur MongoDB. Une `Playlist` privée inclut `id`, `name`, `trackIds` et `createdAt`.

Pochettes : le type réel est vérifié d'après les premiers octets du fichier (un fichier renommé est refusé) ; l'image est stockée dans le document MongoDB du morceau, comme la photo de profil. Une pochette invalide ou trop lourde à l'import renvoie `400` et aucun morceau n'est créé.

Erreurs courantes : `400` validation, `401` authentification, `404` ressource ou piste absente/non autorisée, `409` email déjà utilisé. La suppression renvoie `500` si le serveur ne peut pas effacer le fichier audio de GridFS ou disque.

`POST /auth/logout` exige un JWT valide, sans corps de requête. Le serveur
enregistre son empreinte jusqu'à son expiration afin de refuser son utilisation
ultérieure. La réponse est `204` sans corps ; un JWT absent, invalide, expiré
ou déjà révoqué reçoit `401`.
