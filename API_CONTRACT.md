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
| PUT | `/users/me/profile` | JWT, `{name,bio,profileVisibility}` | `200 User` ; bio limitée à 500 caractères, visibilité `public` ou `private` |
| PUT | `/users/me/avatar` | JWT, multipart `avatar` | `200 User` ; image JPEG, PNG ou WebP, 2 Mo max, stockée dans MongoDB |
| GET | `/users/me/avatar` | JWT | flux image privé, `Cache-Control: no-store` ; `404` si aucune image |
| DELETE | `/users/me/avatar` | JWT | `200 User` |
| GET | `/tracks?page=1&limit=5` | JWT | `Page<Track>` réunissant les morceaux importés par l'utilisateur et les morceaux accessibles ajoutés à sa bibliothèque |
| POST | `/tracks` | JWT, multipart : `audio`, `cover?`, `title`, `bpm?`, `key?`, `waveform`, `tuning?`, `genre?`, `level?`, `visibility?` | `201 Track` ; pochette JPEG, PNG ou WebP, 2 Mo max ; le navigateur analyse le son avant l'envoi |
| POST | `/library/:trackId` | JWT, identifiant du morceau accessible | `200 {trackId,inLibrary,isOwnedByViewer}` ; ajout idempotent à la bibliothèque sans devenir l'auteur |
| PUT | `/tracks/:id` | JWT, un ou plusieurs champs parmi `{bpm,key,waveform,tuning,genre,level,visibility}` | `200 Track` mis à jour |
| GET | `/tracks/:id/cover` | JWT, piste de l'utilisateur ou piste publique | image de la pochette ; `404` si aucune pochette ou piste privée d'un autre utilisateur |
| PUT | `/tracks/:id/cover` | JWT, multipart `cover`, piste de l'utilisateur | `200 Track` avec `hasCover: true` ; remplace la pochette |
| DELETE | `/tracks/:id/cover` | JWT, piste de l'utilisateur | `200 Track` avec `hasCover: false` |
| GET | `/studio/projects` | JWT | `200 StudioProjectSummary[]` projets de l'utilisateur, du plus récent au plus ancien |
| POST | `/studio/projects` | JWT, `{name}` (1–80 caractères) | `201 StudioProject` vide, privé, appartenant à l'utilisateur |
| GET | `/studio/projects/:id` | JWT | `200 StudioProject` ; `404` si absent ou appartenant à un autre utilisateur |
| PUT | `/studio/projects/:id` | JWT, un ou plusieurs champs parmi `{name, bpm, visibility, tracks}` | `200 StudioProject` ; `tracks` remplace la liste complète des pistes (4 maximum) ; `400` si on publie un projet vide |
| DELETE | `/studio/projects/:id` | JWT | `204` ; supprime aussi les imports MP3 que plus aucun projet n'utilise |
| POST | `/studio/uploads` | JWT, multipart `audio` (MP3 uniquement, 25 Mo max) | `201 StudioUpload` ; fichier privé stocké dans GridFS, absent de la bibliothèque |
| GET | `/studio/uploads/:id/audio` | JWT, import appartenant à l'utilisateur | flux `audio/mpeg` ; `404` sinon |
| GET | `/tracks/:id/audio` | JWT | flux audio si propriétaire, piste publique, abonnement accepté ou partage privé explicite ; `404` sinon |
| DELETE | `/tracks/:id` | JWT, piste appartenant à l'utilisateur | `204` ; supprime les métadonnées MongoDB et le fichier audio de GridFS (ou le fichier disque historique) |
| GET | `/playlists` | JWT | `200 Playlist[]` appartenant à l'utilisateur |
| POST | `/playlists` | JWT, `{name}` | `201 Playlist` |
| PUT | `/playlists/:id/tracks` | JWT, `{trackId,action}` (`add` ou `remove`) | `200 Playlist` ; `add` accepte les morceaux appartenant à l'utilisateur ou lisibles par lui |
| DELETE | `/playlists/:id` | JWT | `204` |
| GET | `/favorites` | JWT | `200 Track[]` liste des morceaux favoris toujours accessibles avec `favoritedAt` |
| GET | `/favorites/ids` | JWT | `200 string[]` identifiants des favoris dont le morceau reste accessible |
| POST | `/favorites/:trackId` | JWT, morceau lisible par l'utilisateur | `201 Favorite` ajoute la musique aux favoris ; avertit le propriétaire lors d'un nouvel ajout par un autre utilisateur ; `404` si absente ou inaccessible |
| DELETE | `/favorites/:trackId` | JWT | `204` retire la musique des favoris |
| PUT | `/favorites/:trackId/visibility` | JWT, `{visibility}` (`public` ou `private`) | modifie la visibilité du favori |
| GET | `/users/search?q=...` | JWT | `200 User[]` utilisateurs trouvés avec visibilité limitée |
| GET | `/users/:id` | JWT | `200 User` ; bio et identité visibles, contenu filtré par profil, abonnement et visibilité |
| GET | `/friends` | JWT | `200 User[]` comptes suivis par l'utilisateur (route conservée pour compatibilité) |
| GET | `/followers` | JWT | `200 User[]` abonnés acceptés |
| GET | `/friends/requests` | JWT | `200` demandes reçues pour suivre le compte |
| GET | `/users/:id/followers` | JWT | `200 User[]` abonnés du profil demandé |
| GET | `/users/:id/following` | JWT | `200 User[]` abonnements du profil demandé |
| POST | `/friends/:userId/request` | JWT | `201` suit immédiatement un profil public ou demande à suivre un profil privé |
| PUT | `/friends/:userId/accept` | JWT | `200 {status:"accepted"}` accepte uniquement le suivi entrant, sans suivre en retour |
| DELETE | `/friends/:userId` | JWT | `204` supprime uniquement l'abonnement sortant de l'utilisateur connecté |
| POST | `/users/:id/block` | JWT | `201 {blocked:true}` ; supprime aussi les relations |
| DELETE | `/users/:id/block` | JWT | `204` débloque l'utilisateur |
| GET | `/tracks/search?q=...&bpm=...&key=...&genre=...` | JWT | `200 Track[]` morceaux publics, accessibles aux abonnés ou partagés |
| GET | `/discover?type=all\|mp3\|studio&sort=recent\|popular&q=&limit=12` | JWT | `200 {items: DiscoverItem[], total}` contenus publics de tous les utilisateurs |
| GET | `/discover/studio/:id` | JWT, création publique ou à soi | `200 StudioProject` sans identifiants de sources, pour calculer le mix |
| GET | `/discover/studio/:id/clips/:clipId/audio` | JWT, création publique ou à soi | flux audio de la piste ; `404` si sa source est la piste privée d'un autre utilisateur |
| GET | `/favorites/studio` | JWT | `200 DiscoverItem[]` créations favorites encore visibles |
| POST | `/favorites/studio/:projectId` | JWT, création publique ou à soi | `201 StudioFavorite` (sans doublon) ; `404` sinon |
| DELETE | `/favorites/studio/:projectId` | JWT | `204` ; `404` si absent du favori |
| POST | `/tracks/:id/share/:userId` | JWT | `201 Track` partage privé avec un utilisateur |
| DELETE | `/tracks/:id/share/:userId` | JWT | `204` révoque le partage |
| GET | `/tracks/:id/access` | JWT | `200 User[]` personnes ayant reçu le partage |
| GET | `/notifications` | JWT | `50` notifications les plus récentes |
| GET | `/notifications/unread-count` | JWT | `{count}` nombre de notifications non lues |
| PUT | `/notifications/:id/read` | JWT | marque une notification comme lue |
| PUT | `/notifications/read-all` | JWT | marque toutes les notifications comme lues |
| GET | `/activity?page=1&limit=10&type?=track_added|track_favorited|playlist_created` | JWT | `Page<SocialActivity>` limitée aux activités des profils suivis |
| PUT | `/activity/:id/hide` | JWT | masque une activité pour l'utilisateur courant |
| DELETE | `/friends/requests/:requestId` | JWT | refuse une demande de suivi |
| GET | `/blocks` | JWT | liste des utilisateurs bloqués |
| GET | `/users/:id/avatar` | JWT | avatar public ou de profil privé limité aux non-bloqués |

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. Lors d'un import, l'absence de `visibility` utilise automatiquement la visibilité du profil : publique pour un profil public, privée pour un profil privé. Une visibilité explicite dans le formulaire l'emporte sur cette valeur. Chaque piste contient `author: {id,name,hasProfileImage}` pour identifier son auteur dans la bibliothèque. Dans la bibliothèque, `isOwnedByViewer` distingue les imports de l'utilisateur des morceaux d'autres auteurs ajoutés avec `POST /library/:trackId`; `inLibrary` indique leur présence dans la collection. Les morceaux sauvegardés ne sont renvoyés que tant que leur accès est autorisé. Ils restent absents de la grille des morceaux du profil, qui ne contient que les pistes dont le profil consulté est l'auteur. Un objet `Track` inclut `hasCover` (pochette présente ou non ; les octets de l'image ne sont jamais inclus), `bpm` (20–300 ou `null`), `key`, `waveform` (128 amplitudes entre 0 et 1), `tuning`, `genre` et `level`. Le navigateur analyse localement l’audio décodé avant son upload ; les octets audio ne sont pas envoyés à un service tiers pour cette analyse. BPM et tonalité peuvent être corrigés manuellement. La forme d’onde n’est affichée que si l’utilisateur ouvre sa visualisation depuis le lecteur. Les pistes plus anciennes sans analyse conservent une forme d’onde vide. Formats audio acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum. Les filtres de format, date, BPM, tonalité, accordage, genre, niveau, favoris et tri s'appliquent aux pistes de la page courante.
### Visibilité et page Découvrir

Les morceaux (`Track`) et les projets du studio ont un champ `visibility` (`private` par défaut, `friends` pour les abonnés acceptés, ou `public`) et `publishedAt` (date de la dernière publication publique, `null` si privé ou réservé aux abonnés). Les morceaux enregistrés avant l'ajout de ce champ sont privés. Les imports MP3 du studio restent toujours privés.

Une ressource privée n'est visible que par son propriétaire, sauf piste partagée directement ou visible par un abonné accepté selon sa visibilité. Elle est exclue des requêtes `/discover`. Un projet ne peut être publié que s'il contient au moins une piste.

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


`Track.visibility` vaut `private` par défaut, puis `friends` (abonnés acceptés) ou `public`. `sharedWith`
contient les identifiants des utilisateurs ayant reçu un partage privé. Le champ
est masqué des réponses normales et peut être consulté par le propriétaire sur
`GET /api/tracks/:id/access`.

`User` inclut `bio`, `profileVisibility`, les compteurs d'abonnés/abonnements et l'état d'abonnement, sans exposer l'e-mail, les octets de la photo ni le mot de passe dans le profil public. Un profil privé révèle à tout visiteur son nom, sa photo et sa biographie ; seuls les abonnés acceptés voient ses morceaux partagés. Les favoris d'un autre utilisateur ne sont renvoyés que si leur visibilité est `public` et que le visiteur a aussi le droit de lire le morceau. Un blocage rend le profil introuvable, y compris par accès direct.

`Favorite.visibility` vaut `private` par défaut. Le réglage public du favori ne modifie pas les droits de lecture du morceau lui-même. Une `Playlist` privée inclut `id`, `name`, `trackIds` et `createdAt`.

Les notifications peuvent être de type `friend_request`, `new_follower`,
`track_published` ou `track_favorited`. Une notification `track_favorited` est
créée uniquement lorsqu'un autre utilisateur ajoute réellement la piste aux
favoris, pas lors d'un nouvel appel idempotent ni lorsque l'auteur favorise sa
propre piste. La cloche actualise ses notifications et son compteur toutes les
15 secondes lorsque l'utilisateur est connecté.

Pochettes : le type réel est vérifié d'après les premiers octets du fichier (un fichier renommé est refusé) ; l'image est stockée dans le document MongoDB du morceau, comme la photo de profil. Une pochette invalide ou trop lourde à l'import renvoie `400` et aucun morceau n'est créé.

Erreurs courantes : `400` validation, `401` authentification, `404` ressource ou piste absente/non autorisée, `409` email déjà utilisé. La suppression renvoie `500` si le serveur ne peut pas effacer le fichier audio de GridFS ou disque.

`POST /auth/logout` exige un JWT valide, sans corps de requête. Le serveur
enregistre son empreinte jusqu'à son expiration afin de refuser son utilisation
ultérieure. La réponse est `204` sans corps ; un JWT absent, invalide, expiré
ou déjà révoqué reçoit `401`.
