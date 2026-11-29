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
