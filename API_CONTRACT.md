# Contrat HTTP

Base : `/api`. Sauf inscription et connexion, envoyer `Authorization: Bearer <token>`.

Le contrat HTTP ne dépend pas du choix de persistance : le backend fourni utilise Mongoose et MongoDB. MongoDB conserve les utilisateurs et métadonnées. Les octets des fichiers audio sont stockés dans GridFS, dans la même base, afin qu’ils restent disponibles depuis chaque instance du serveur. Les anciens fichiers locaux sont migrés vers GridFS au démarrage lorsqu’ils sont encore présents dans `backend/data/uploads`.

| Méthode | Route | Requête | Réponse principale |
|---|---|---|---|
| GET | `/health` | - | `{ "status": "ok" }` |
| POST | `/auth/register` | `{name,email,password}` | `201 {token,user}` si SMTP absent ; sinon `201 {requiresEmailVerification,message}` |
| POST | `/auth/login` | `{email,password}` | `200 {token,user}` ; refuse un compte dont l'email n'est pas confirmé |
| POST | `/auth/refresh` | cookie `gpc_refresh` | `200 {token,user}` et rotation du cookie ; `401` si absent, expiré ou invalide |
| POST | `/auth/logout` | JWT facultatif et/ou cookie `gpc_refresh` | `204` ; révoque les deux sessions fournies |
| POST | `/auth/email-confirmation` | `{token}` | confirme l'adresse email ; `400` si le lien est invalide ou expiré |
| POST | `/auth/email-confirmation/resend` | `{email}` | réponse générique pour éviter de révéler l'existence d'un compte ; `503` si SMTP absent |
| POST | `/auth/password-reset` | `{email}` | réponse générique ; `503` si SMTP absent |
| POST | `/auth/password-reset/confirm` | `{token,password}` | change le mot de passe et révoque les sessions de renouvellement |
| GET | `/users/me` | JWT | `200 User` |
| DELETE | `/users/me` | JWT, `{password,confirmation:"SUPPRIMER"}` | `204` ; supprime le compte, ses données associées et ses fichiers audio |
| POST | `/uploads/resumable` | JWT, `{target:"track"\|"studio",originalName,mimeType,size}` | `201 {uploadId,chunkSize,totalChunks,uploadedChunks}` ; ouvre une session reprenable de 24 h, fichier de 25 Mo max |
| GET | `/uploads/resumable/:uploadId` | JWT | état des blocs reçus ; la session est privée à son propriétaire |
| PUT | `/uploads/resumable/:uploadId/:index` | JWT, corps binaire `application/octet-stream` (un bloc de 5 Mio maximum) | état actualisé ; blocs répétés identiques acceptés, contenus différents refusés |
| DELETE | `/uploads/resumable/:uploadId` | JWT | `204` annule et supprime la session temporaire |
| PUT | `/users/me` | `{name}` + JWT | `200 User` |
| PUT | `/users/me/profile` | JWT, `{name,bio,profileVisibility}` | `200 User` ; bio limitée à 500 caractères, visibilité `public` ou `private` |
| PUT | `/users/me/avatar` | JWT, multipart `avatar` | `200 User` ; image JPEG, PNG ou WebP, 2 Mo max, stockée dans MongoDB |
| GET | `/users/me/avatar` | JWT | flux image privé, `Cache-Control: no-store` ; `404` si aucune image |
| DELETE | `/users/me/avatar` | JWT | `200 User` |
| GET | `/tracks?page=1&limit=5&q=&format=&dateDays=&sort=newest&bpmMin=&bpmMax=&key=&tuning=&genre=&level=&favoritesOnly=` | JWT | `Page<Track>` filtrée puis paginée côté serveur, réunissant les imports et les morceaux accessibles ajoutés à la bibliothèque |
| POST | `/tracks` | JWT, multipart : `audio` (compatibilité) ou `uploadId`, `cover?`, `title`, `bpm?`, `key?`, `waveform`, `tuning?`, `genre?`, `level?`, `visibility?` | `201 Track` ; finalise l'upload reprenable ; pochette JPEG, PNG ou WebP, 2 Mo max ; `422` si ClamAV détecte une menace, `503` si l'analyse activée est indisponible |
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
| POST | `/studio/uploads` | JWT, multipart `audio` (compatibilité) ou `uploadId` (MP3 uniquement, 25 Mo max) | `201 StudioUpload` ; finalise l'upload reprenable ; fichier privé stocké dans GridFS, absent de la bibliothèque ; mêmes erreurs antivirus |
| GET | `/studio/uploads/:id/audio` | JWT, import appartenant à l'utilisateur | flux `audio/mpeg` ; `404` sinon |
| GET | `/tracks/:id/audio` | JWT | flux audio si propriétaire, piste publique, abonnement accepté ou partage privé explicite ; `404` sinon |
| DELETE | `/tracks/:id` | JWT, piste appartenant à l'utilisateur | `204` ; supprime les métadonnées MongoDB et le fichier audio de GridFS (ou le fichier disque historique) |
| POST | `/history/:trackId` | JWT, piste accessible | `200 {id,trackId,positionMs,lastPlayedAt}` ; ajoute une écoute distincte et retourne la position enregistrée |
| GET | `/history/:trackId/position` | JWT, piste accessible | `200 {positionMs}` ; retourne la position de reprise sans enregistrer une écoute |
| PUT | `/history/:trackId/position` | JWT, `{positionMs}` (entier de 0 à 86 400 000), piste accessible | `200 ListeningHistory` ; enregistre la position de reprise |
| GET | `/history?page=1&limit=20` | JWT | `200 {items,page,limit,total,pages}` ; chaque élément `{id,legacy,track,positionMs,playedAt}` représente une écoute privée, pour une piste encore accessible |
| DELETE | `/history/entries/:id` | JWT | `204` supprime une écoute individuelle du compte connecté ; `404` si absente ou appartenant à un autre compte |
| DELETE | `/history/legacy/:trackId` | JWT | `204` supprime une des anciennes écoutes agrégées ; `404` s'il n'en reste aucune |
| DELETE | `/history/:trackId` | JWT | `204` supprime toutes les écoutes et la position de cette piste pour le compte connecté |
| DELETE | `/history` | JWT | `204` supprime tout l'historique du compte connecté |
| GET | `/playlists` | JWT | `200 Playlist[]` dont l'utilisateur est propriétaire ou collaborateur actif, hors propriétaires bloqués |
| GET | `/playlists/open?page=1` | JWT, page entière de 1 à 10 000 | `200 {items:[{id,name,owner:{id,name}}],page,hasMore}` : 50 playlists publiques ouvertes au plus par page, hors playlists déjà rejointes et propriétaires bloqués |
| GET | `/playlists/invitations` | JWT | `200 {id,name,owner:{id,name}}[]` invitations en attente, hors propriétaires bloqués |
| POST | `/playlists` | JWT, JSON ou multipart `{name,description?,type?,visibility?,cover?}` | `201 Playlist` ; `type` = `personal` (défaut) ou `collaborative` (`400` sinon) ; `visibility` `private` (défaut) ou `public` ; collaborative publique = `open`, privée = `invite` ; couverture JPEG/PNG/WebP 2 Mo max |
| PUT | `/playlists/:id` | JWT propriétaire, `{name?,description?}` | `200 Playlist` |
| GET | `/playlists/:id/cover` | JWT, lecteur autorisé | `200` image de couverture ; `404` si absente ou playlist illisible |
| PUT / DELETE | `/playlists/:id/cover` | JWT propriétaire, multipart `cover` | `200 Playlist` / `200 Playlist` |
| GET | `/playlists/:id/content` | JWT, propriétaire, collaborateur ou playlist publique | `200 Track[]` dans l'ordre de la playlist, filtrés selon les droits de lecture du demandeur ; `404` pour une playlist privée d'un tiers |
| GET | `/playlists/:id/suggestions` | JWT, propriétaire ou collaborateur | `200 Track[]` : jusqu'à 10 pistes accessibles absentes de la playlist, parmi les 200 candidates les plus récentes |
| PUT | `/playlists/:id/collaboration` | JWT propriétaire, `{mode:"none"\|"invite"\|"open"}` | `200 Playlist` ; `open` exige une playlist publique ; `none` retire membres et invitations |
| GET | `/playlists/:id/members` | JWT, membre, propriétaire ou playlist collaborative publique | `200 {id,name,hasProfileImage,role:"owner"\|"member",status:"member"\|"invited"}[]` ; créateur en premier ; invitations visibles du seul propriétaire ; `404` pour une playlist personnelle |
| POST | `/playlists/:id/invitations` | JWT propriétaire, `{userId}` | `201 {invited:true}` ; playlist collaborative uniquement et invité ami (`403` sinon) |
| DELETE | `/playlists/:id/members/:userId` | JWT propriétaire | `204` révoque l'invitation ou retire le collaborateur |
| POST | `/playlists/:id/join` | JWT, invitation en attente ou playlist ouverte publique | `200 Playlist` ; accepte l'invitation ou rejoint la playlist |
| DELETE | `/playlists/:id/membership` | JWT, membre ou invité | `204` quitte la playlist ou refuse l'invitation |
| PUT | `/playlists/:id/tracks` | JWT, `{trackId,action}` (`add` ou `remove`) | `200 Playlist` ; propriétaire : ajout et retrait ; collaborateur : ajout uniquement ; le morceau ajouté doit être lisible par l'auteur de l'ajout |
| PUT | `/playlists/:id/visibility` | JWT propriétaire, `{visibility:"public"\|"private"}` | `200 Playlist` ; rendre privée une playlist ouverte la passe en mode invitation sans retirer les membres |
| DELETE | `/playlists/:id` | JWT propriétaire | `204` |
| GET | `/favorites` | JWT | `200 Track[]` liste des morceaux favoris toujours accessibles avec `favoritedAt` |
| GET | `/favorites/ids` | JWT | `200 string[]` identifiants des favoris dont le morceau reste accessible |
| POST | `/favorites/:trackId` | JWT, morceau lisible par l'utilisateur | `201 Favorite` ajoute la musique aux favoris ; avertit le propriétaire lors d'un nouvel ajout par un autre utilisateur ; `404` si absente ou inaccessible |
| DELETE | `/favorites/:trackId` | JWT | `204` retire la musique des favoris |
| PUT | `/favorites/:trackId/visibility` | JWT, `{visibility}` (`public` ou `private`) | modifie la visibilité du favori |
| GET | `/users/search?q=...` | JWT | `200 User[]` utilisateurs trouvés avec visibilité limitée |
| GET | `/users/:id` | JWT | `200 User` ; bio et identité visibles, morceaux, projets Studio et playlists publiques filtrés par profil, abonnement et visibilité |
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
| GET | `/discover?type=all\|mp3\|studio&sort=recent\|popular&q=&page=1&limit=12` | JWT | `200 {items, page, limit, total, pages}` contenus publics recherchables et paginés |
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

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. La route de bibliothèque accepte les filtres `q`, `format` (`MP3`, `WAV`, `OGG`, `M4A`), `dateDays`, `sort` (`newest`, `oldest`, `title`, `bpm`), `bpmMin`, `bpmMax`, `key`, `tuning`, `genre`, `level` et `favoritesOnly=true`; elle filtre toute la collection accessible avant de calculer le total et la page. La recherche textuelle ignore les accents. Lors d'un import, l'absence de `visibility` utilise automatiquement la visibilité du profil : publique pour un profil public, privée pour un profil privé. Une visibilité explicite dans le formulaire l'emporte sur cette valeur. Chaque piste contient `author: {id,name,hasProfileImage}` pour identifier son auteur dans la bibliothèque. Dans la bibliothèque, `isOwnedByViewer` distingue les imports de l'utilisateur des morceaux d'autres auteurs ajoutés avec `POST /library/:trackId`; `inLibrary` indique leur présence dans la collection. Les morceaux sauvegardés ne sont renvoyés que tant que leur accès est autorisé. Ils restent absents de la grille des morceaux du profil, qui ne contient que les pistes dont le profil consulté est l'auteur. Un objet `Track` inclut `hasCover` (pochette présente ou non ; les octets de l'image ne sont jamais inclus), `bpm` (20–300 ou `null`), `key`, `waveform` (128 amplitudes entre 0 et 1), `tuning`, `genre` et `level`. Le navigateur analyse localement l’audio décodé avant son upload ; les octets audio ne sont pas envoyés à un service tiers pour cette analyse. BPM et tonalité peuvent être corrigés manuellement. La forme d’onde n’est affichée que si l’utilisateur ouvre sa visualisation depuis le lecteur. Les pistes plus anciennes sans analyse conservent une forme d’onde vide. Formats audio acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum.

Les nouveaux imports audio passent par `/uploads/resumable` : le navigateur conserve l'identifiant de session dans l'onglet et ne renvoie que les blocs manquants lors d'une reprise. Les blocs et l'assemblage restent temporairement sur disque, chaque bloc fait au plus 5 Mio et une session inactive expire après 24 h. Une piste ou un import Studio n'est créé qu'après assemblage et scan ClamAV ; les sessions sont supprimées après succès, après détection d'une menace et lors de la suppression du compte. Les routes multipart historiques qui envoient directement `audio` restent compatibles.

L'historique enregistre une entrée par lecture démarrée, y compris les répétitions en boucle, mais pas les reprises après pause. Les anciennes écoutes agrégées sont représentées individuellement avec `legacy: true` et `playedAt: null`, car leurs dates individuelles ne sont pas connues. Leur position de reprise est commune à la piste.

### Visibilité et page Découvrir

Les morceaux (`Track`) et les projets du studio ont un champ `visibility` (`private` par défaut, `friends` pour les abonnés acceptés, ou `public`) et `publishedAt` (date de la dernière publication publique, `null` si privé ou réservé aux abonnés). Les morceaux enregistrés avant l'ajout de ce champ sont privés. Les imports MP3 du studio restent toujours privés.

Une ressource privée n'est visible que par son propriétaire, sauf piste partagée directement ou visible par un abonné accepté selon sa visibilité. Elle est exclue des requêtes `/discover`. Un projet ne peut être publié que s'il contient au moins une piste.

`GET /discover` : `type` filtre les morceaux (`mp3`, tous formats de la bibliothèque) ou les créations (`studio`) ; `q` (80 caractères max) cherche dans le titre ou le nom de l'artiste sans tenir compte de la casse ni des accents ; `sort=popular` classe par nombre de favoris puis par date de publication, `sort=recent` par date de publication ; `page` (1 par défaut) et `limit` (1–50) paginent la liste complète. `favoriteCount` n'est exposé qu'à partir de cinq utilisateurs distincts, sinon vaut `null`; le classement utilise le compte complet côté serveur. `400` si un paramètre est invalide.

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

Le profil comprend au plus 20 playlists publiques, triées de la plus récente à la
plus ancienne. `playlists[]` contient `{id,name,trackIds,createdAt}` ; les IDs de
pistes privées ou autrement inaccessibles sont filtrés selon les droits du
visiteur. Les playlists privées ne sont jamais exposées sur un profil public.

`Favorite.visibility` vaut `private` par défaut. Le réglage public du favori ne modifie pas les droits de lecture du morceau lui-même. Une `Playlist` inclut `id`, `name`, `trackIds`, `createdAt`, `visibility`, `ownerId` et `collaboration` (`none`, `invite`, `open`). Les réponses des listes et des modifications incluent aussi `isOwner`. Pour un collaborateur, les identifiants des morceaux inaccessibles sont filtrés ; la route `content` filtre aussi les morceaux inaccessibles au propriétaire. Les morceaux ajoutés à une playlist ne deviennent pas automatiquement accessibles aux autres membres ni ajoutés à leur bibliothèque.

Une invitation doit être acceptée. Seul le propriétaire gère les invitations (aux amis uniquement), les membres, les retraits de morceaux, la visibilité et la suppression. Une `Playlist` inclut aussi `description`, `hasCover`, `type` (`personal` ou `collaborative`, dérivé de `collaboration`) et `memberCount`, ainsi que `isMember` pour un non-propriétaire. Le type et la visibilité sont indépendants. Rendre privée une collaborative publique conserve les membres mais ferme les adhésions libres. `/discover` accepte `type=playlist` (playlists personnelles publiques) et `type=collaborative` (playlists collaboratives publiques) et renvoie des éléments `kind:"playlist"` ; `type=all` n'inclut que les playlists personnelles. Le profil d'un utilisateur expose toutes ses playlists à lui-même (avec `visibility`, `type`, `memberCount`) et seulement les publiques aux autres. Un membre peut quitter la playlist ; une personne bloquée dans un sens ou dans l'autre ne peut pas la rejoindre ou la consulter. Le mode `open` est un choix explicite : la playlist est alors découverte par tous les utilisateurs connectés, même si le profil du propriétaire est privé ; les droits de chaque piste restent inchangés. Les suggestions favorisent le genre puis la tonalité communs aux morceaux accessibles de la playlist, et retiennent les plus récents en cas d'égalité ; pour une playlist vide, elles proposent les pistes accessibles les plus récentes. Elles ne requièrent pas d'analyse automatique audio ni de service tiers.

Erreurs de collaboration : `400` identifiant ou mode invalide ; `401` JWT manquant ou invalide ; `404` playlist, invitation ou utilisateur inconnu ou non autorisé (y compris blocage, accès retiré ou mode incompatible) ; `500` erreur serveur.

Les notifications peuvent être de type `friend_request`, `new_follower`,
`track_published` ou `track_favorited`. Une notification `track_favorited` est
créée uniquement lorsqu'un autre utilisateur ajoute réellement la piste aux
favoris, pas lors d'un nouvel appel idempotent ni lorsque l'auteur favorise sa
propre piste. La cloche actualise ses notifications et son compteur toutes les
15 secondes lorsque l'utilisateur est connecté.

Pochettes : le type réel est vérifié d'après les premiers octets du fichier (un fichier renommé est refusé) ; l'image est stockée dans le document MongoDB du morceau, comme la photo de profil. Une pochette invalide ou trop lourde à l'import renvoie `400` et aucun morceau n'est créé.

Erreurs courantes : `400` validation, `401` authentification, `404` ressource ou piste absente/non autorisée, `409` email déjà utilisé. La suppression renvoie `500` si le serveur ne peut pas effacer le fichier audio de GridFS ou disque.

`POST /auth/logout` accepte un JWT et/ou le cookie de renouvellement, sans corps
de requête. Le serveur révoque les éléments fournis, efface le cookie et renvoie
`204` ; l'appel reste idempotent lorsqu'aucun jeton valide n'est fourni.

Les connexions et inscriptions réussies émettent un JWT d'accès valable 2 heures
et un cookie `gpc_refresh` HttpOnly, `SameSite=Lax`, limité à `/api/auth` et valable
30 jours. En production, le cookie est également `Secure`. Le serveur ne stocke
que l'empreinte du jeton de renouvellement ; chaque renouvellement consomme
l'ancien jeton et émet un nouveau cookie. Le frontend doit envoyer les requêtes
de renouvellement et de déconnexion avec les credentials.

Lorsque SMTP est configuré (`MAIL_HOST`, `MAIL_USER`, `MAIL_PASSWORD` et
`MAIL_FROM`), les nouveaux comptes doivent confirmer leur adresse avant de
pouvoir se connecter. Les liens de confirmation et de réinitialisation expirent
après une heure et seuls leurs hashes sont stockés. Sans SMTP, l'inscription
reste disponible sans confirmation ; les endpoints de renvoi et de demande de
réinitialisation répondent `503`.

ClamAV utilise l'exécutable `clamscan` local (`CLAMSCAN_PATH` pour le chemin).
Le scan est activé automatiquement en production, ou explicitement avec
`CLAMAV_ENABLED=true`; sans scan activé, le développement local reste utilisable.
Une détection renvoie `422`, une panne ou un délai dépassé renvoie `503` et le
fichier temporaire est supprimé : aucun upload n'est accepté sans résultat
positif du scanner lorsqu'il est activé.

La suppression définitive du compte exige le mot de passe actuel et la valeur
exacte `SUPPRIMER`. Les morceaux et imports audio GridFS, projets Studio,
favoris, bibliothèques, playlists, relations sociales, notifications, sessions
et événements associés sont supprimés ou nettoyés ; le cookie de renouvellement
est effacé. Les JWT d'accès déjà émis pour ce compte sont refusés pendant leur
durée de validité.
