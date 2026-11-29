# Rapport — RetroSound Records

## Direction du projet

RetroSound Records devient une plateforme musicale centrée sur la collection et
la découverte. L’objectif à terme est de permettre aux membres de publier des
morceaux accessibles à tous ou de garder des fichiers privés, puis de partager
ces derniers avec leurs amis.

Le périmètre fonctionnel envisagé comprend :

- la recherche de fichiers publics et une sélection des ajouts récents ;
- les relations entre membres (invitations, acceptation et suppression) et un
  aperçu de leur activité ;
- le partage de fichiers privés avec des amis, avec la possibilité de retirer
  un accès.

Ces fonctionnalités ne sont pas encore implémentées. Elles seront ajoutées
progressivement, avec des tests unitaires pour chaque comportement nouveau.

## Direction artistique

L’interface adopte la palette Vintage Cream `#F5EBD9`, Old Paper `#E6D1B3`,
Warm Camel `#C58B52`, Burnt Orange `#D96B35`, Terracotta `#A64722` et Dark
Chocolate `#572811`. Les titres utilisent Playfair Display, le logo Lobster et
les textes DM Sans.

Les pages utilisent des surfaces ivoire, une navigation chocolat, des accents
terracotta, des pochettes illustrées façon vinyle et un lecteur audio chocolat
aux commandes crème. Le thème clair est initialisé par défaut ; le thème sombre
reste disponible dans la même gamme de couleurs.

## Premier jalon réalisé

- nouvelle identité RetroSound Records et nouveau texte de présentation ;
- refonte des écrans de connexion et d’inscription, de la bibliothèque, des
  playlists et des éléments partagés (navigation, formulaire, lecteur et pied
  de page) ;
- illustrations de pochettes produites en CSS, sans ajouter de dépendance ni
  inventer un champ de données d’image qui n’existe pas encore ;
- adaptation aux petits écrans et conservation des parcours et opérations
  existants.

Cette étape est visuelle : elle ne modifie ni l’API ni les règles d’accès aux
fichiers. La recherche reste limitée à la collection actuelle jusqu’à
l’implémentation du catalogue public.

## Découpage proposé

1. Ajouter la visibilité publique/privée aux fichiers et protéger les
   opérations côté serveur.
2. Construire le catalogue public, la recherche et la liste des ajouts récents.
3. Ajouter les invitations, les relations d’amitié et l’activité des amis.
4. Ajouter les partages privés révocables, puis valider les parcours complets.

Les étapes fonctionnelles seront précisées avec les consignes correspondantes
avant leur implémentation.

## Vérifications

- `npm test` dans `frontend-starter` : 32 tests réussis, répartis sur 4 fichiers.
- `npm run build` dans `frontend-starter` : compilation réussie.
- Prévisualisation navigateur : pages de connexion, inscription, bibliothèque
  et playlists consultées ; largeur mobile sans débordement horizontal ;
  bascule des thèmes clair et sombre vérifiée.

## Jalons sociaux initiés

Le premier jalon social a été commencé autour de la confidentialité et des
relations entre membres.

- ajout de la visibilité `public` ou `private` au profil ;
- ajout des visibilités `public`, `friends` et `private` aux morceaux ;
- nouveaux modèles MongoDB pour les demandes d'amitié et les blocages ;
- routes d'envoi, d'acceptation, de suppression et de blocage ;
- recherche globale de membres ;
- recherche globale de morceaux publics, amis ou partagés ;
- interface Communauté pour rechercher les membres, accepter les demandes,
  retirer un ami ou bloquer un utilisateur ;
- sélecteur de visibilité dans le formulaire du profil ;
- sélecteur de visibilité lors de l'import et dans les métadonnées ;
- partage privé et révocation définis côté API ;
- consultation des utilisateurs autorisés sur une piste ;
- vérification de la visibilité avant l'envoi du fichier audio.

Les suggestions automatiques, l'activité des amis, les capsules sonores et
les salles d'écoute restent prévues dans les jalons suivants.

## Vérifications sociales

- `npm test` dans `backend` : 19 tests réussis ;
- `npm test` dans `frontend-starter` : 46 tests réussis ;
- `npm run build` dans `frontend-starter` : compilation réussie ;
- contrat HTTP complété dans `API_CONTRACT.md`;
- feuille de route mise à jour dans `ROADMAP.md`.

## Interface sociale enrichie

- cloche de notifications compacte avec compteur, liste déroulante et défilement ;
- demandes d'amitié acceptables ou refusables directement depuis la cloche ;
- notifications lors de la publication publique ou réservée aux amis ;
- mode sombre avec fond brun très foncé conservant le header et les cartes existants ;
- profil inspiré d'Instagram avec grille des morceaux ;
- menu photo de profil avec aperçu agrandi, changement et suppression ;
- paramètres du profil accessibles depuis un engrenage ;
- paramètres incluant confidentialité, modification du profil, utilisateurs bloqués
  et déconnexion ;
- route de profil individuel `/profile/:id`.
