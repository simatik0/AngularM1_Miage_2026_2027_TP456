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
| POST | `/tracks` | JWT, multipart : `audio`, `title`, `bpm?`, `key?`, `waveform`, `tuning?`, `genre?`, `level?`, `visibility?` | `201 Track` ; le navigateur analyse le son avant l'envoi, les valeurs BPM/tonalité saisies manuellement restent prioritaires |
| POST | `/library/:trackId` | JWT, identifiant du morceau accessible | `200 {trackId,inLibrary,isOwnedByViewer}` ; ajout idempotent à la bibliothèque sans devenir l'auteur |
| PUT | `/tracks/:id` | JWT, un ou plusieurs champs parmi `{bpm,key,waveform,tuning,genre,level,visibility}` | `200 Track` mis à jour |
| GET | `/tracks/:id/audio` | JWT | flux audio |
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
| POST | `/friends/:userId/request` | JWT | `201` suit immédiatement un profil public ou demande à suivre un profil privé |
| PUT | `/friends/:userId/accept` | JWT | `200 {status:"accepted"}` accepte uniquement le suivi entrant, sans suivre en retour |
| DELETE | `/friends/:userId` | JWT | `204` supprime uniquement l'abonnement sortant de l'utilisateur connecté |
| POST | `/users/:id/block` | JWT | `201 {blocked:true}` ; supprime aussi les relations |
| DELETE | `/users/:id/block` | JWT | `204` débloque l'utilisateur |
| GET | `/tracks/search?q=...&bpm=...&key=...&genre=...` | JWT | `200 Track[]` morceaux publics, accessibles aux abonnés ou partagés |
| POST | `/tracks/:id/share/:userId` | JWT | `201 Track` partage privé avec un utilisateur |
| DELETE | `/tracks/:id/share/:userId` | JWT | `204` révoque le partage |
| GET | `/tracks/:id/access` | JWT | `200 User[]` personnes ayant reçu le partage |
| GET | `/notifications` | JWT | `50` notifications les plus récentes |
| GET | `/notifications/unread-count` | JWT | `{count}` nombre de notifications non lues |
| PUT | `/notifications/:id/read` | JWT | marque une notification comme lue |
| PUT | `/notifications/read-all` | JWT | marque toutes les notifications comme lues |
| DELETE | `/friends/requests/:requestId` | JWT | refuse une demande de suivi |
| GET | `/blocks` | JWT | liste des utilisateurs bloqués |
| GET | `/users/:id/avatar` | JWT | avatar public ou de profil privé limité aux non-bloqués |

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. Dans la bibliothèque, `isOwnedByViewer` distingue les imports de l'utilisateur des morceaux d'autres auteurs ajoutés avec `POST /library/:trackId`; `inLibrary` indique leur présence dans la collection. Les morceaux sauvegardés ne sont renvoyés que tant que leur accès est autorisé. Ils restent absents de la grille des morceaux du profil, qui ne contient que les pistes dont le profil consulté est l'auteur. Un objet `Track` inclut `bpm` (20–300 ou `null`), `key`, `waveform` (128 amplitudes entre 0 et 1), `tuning`, `genre` et `level`. Le navigateur analyse localement l’audio décodé avant son upload ; les octets audio ne sont pas envoyés à un service tiers pour cette analyse. BPM et tonalité peuvent être corrigés manuellement. La forme d’onde n’est affichée que si l’utilisateur ouvre sa visualisation depuis le lecteur. Les pistes plus anciennes sans analyse conservent une forme d’onde vide. Formats audio acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum. Les filtres de format, date, BPM, tonalité, accordage, genre, niveau, favoris et tri s'appliquent aux pistes de la page courante.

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

Erreurs courantes : `400` validation, `401` authentification, `404` ressource ou piste absente/non autorisée, `409` email déjà utilisé. La suppression renvoie `500` si le serveur ne peut pas effacer le fichier audio de GridFS ou disque.

`POST /auth/logout` exige un JWT valide, sans corps de requête. Le serveur
enregistre son empreinte jusqu'à son expiration afin de refuser son utilisation
ultérieure. La réponse est `204` sans corps ; un JWT absent, invalide, expiré
ou déjà révoqué reçoit `401`.
