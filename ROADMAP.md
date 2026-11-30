# Feuille de route — RetroSound Records

## Objectif

RetroSound Records doit devenir une plateforme musicale originale permettant
de publier, écouter, organiser et partager des morceaux tout en donnant à la
musique une dimension sociale et mémorielle.

La proposition différenciante du projet est la création de **capsules sonores**
associées à un souvenir, une émotion ou un lieu. Les utilisateurs pourront
échanger des réactions synchronisées à des instants précis, participer à des
salles d'écoute et découvrir des morceaux liés par des ponts musicaux.

## Convention d'avancement

- [x] Fonctionnalité terminée et intégrée.
- [/] Fonctionnalité commencée mais pas complète.
- [ ] Fonctionnalité à réaliser.
- [!] Bug bloquant, décision technique ou vérification nécessaire.

Chaque tâche doit être considérée comme terminée uniquement si :

- [ ] l'API backend est sécurisée ;
- [ ] l'interface frontend est adaptée aux écrans mobiles ;
- [ ] les états de chargement, vide et erreur sont gérés ;
- [ ] les tests ciblés passent ;
- [ ] le rapport et cette feuille de route sont mis à jour.

---

## Vue d'ensemble

| Jalon | Fonction principale | Statut |
|---|---|---|
| M0 | Prototype, compte, profil et lecteur | [/] |
| M1 | Visibilité publique et partage privé | [/] |
| M2 | Social : abonnements, recherche et activité | [/] |
| M3 | Capsules sonores | [ ] |
| M4 | Écoute synchronisée et réactions temporelles | [ ] |
| M5 | Découverte et recommandations | [ ] |
| M6 | Visualisations avancées | [ ] |
| M7 | Qualité, accessibilité et livraison finale | [ ] |

---

# M0 — Prototype existant

## Authentification

- [x] Inscription utilisateur.
- [x] Connexion utilisateur.
- [x] Mot de passe stocké sous forme de hash bcrypt.
- [x] Authentification JWT.
- [x] Déconnexion.
- [x] Révocation du token au logout.
- [x] Protection des routes frontend avec `authGuard`.
- [x] Rafraîchissement automatique de session avec rotation du cookie HttpOnly.
- [x] Confirmation email et réinitialisation du mot de passe si SMTP configuré.

## Profil utilisateur

- [x] Consultation du profil.
- [x] Modification du nom.
- [x] Ajout d'une biographie limitée à 500 caractères.
- [x] Upload d'une photo de profil JPEG, PNG ou WebP.
- [x] Limite de taille de 2 Mo pour l'avatar.
- [x] Consultation de l'image de profil.
- [x] Suppression de l'image de profil.
- [x] Choix entre profil public ou privé.
- [x] Profil public/privé avec pseudo, photo et biographie visibles.
- [x] Afficher les morceaux selon le profil, l'abonnement et leur visibilité.
- [x] Choisir la visibilité publique ou privée de chaque favori.
- [x] Afficher les favoris publics uniquement si le morceau reste accessible.
- [x] Lire, favoriser ou sauvegarder les morceaux accessibles depuis un profil.
- [x] Réserver la grille du profil aux morceaux dont le profil est l'auteur.
- [x] Cloche de notifications sociale.
- [x] Acceptation et refus des demandes depuis la cloche.
- [x] Notifications de publication pour les abonnés.
- [x] Notification lorsque quelqu'un ajoute une piste personnelle à ses favoris.
- [x] Actualisation automatique des notifications et du compteur.
- [x] Fond sombre brun très foncé.
- [x] Profil type réseau social avec grille des morceaux.
- [x] Menu LinkedIn pour la photo de profil.
- [x] Paramètres du compte derrière un engrenage.
- [x] Page publique contenant les morceaux publics et les collections publiques.
- [x] Modification et suppression définitive du compte avec vérification du mot de passe.

## Import et stockage des morceaux

- [x] Upload MP3, WAV, OGG et M4A.
- [x] Limite d'upload de 25 Mo.
- [x] Stockage dans MongoDB GridFS.
- [x] Migration des anciens fichiers disque vers GridFS.
- [x] Suppression des métadonnées MongoDB.
- [x] Suppression du fichier audio associé.
- [x] Suppression réservée au propriétaire.
- [x] Flux audio réservé aux utilisateurs autorisés.
- [x] Scan local ClamAV activé en production et fail-closed lorsqu'il est activé.
- [x] Uploads reprenables par blocs de 5 Mio, conservation 24 h et scan antivirus après assemblage.

## Métadonnées musicales

- [x] Titre du morceau.
- [x] BPM entre 20 et 300.
- [x] Modification manuelle de la tonalité.
- [x] Accordage.
- [x] Genre.
- [x] Niveau débutant, intermédiaire ou avancé.
- [x] Analyse locale du fichier dans le navigateur.
- [x] Forme d'onde limitée à 128 points.
- [x] Visualisation détaillée de la forme d'onde.
- [ ] Détection automatique du genre.
- [ ] Détection automatique des instruments.
- [ ] Détection automatique du début du refrain.

## Bibliothèque

- [x] Liste paginée des morceaux.
- [x] Distinguer les imports personnels des morceaux d'autres auteurs.
- [x] Ajouter à la bibliothèque les morceaux accessibles d'autres comptes.
- [x] Garder les morceaux sauvegardés hors de la grille du profil personnel.
- [x] Filtrer la bibliothèque selon les droits d'accès toujours actifs.
- [x] Recherche textuelle par titre ou nom de fichier.
- [x] Filtre par format.
- [x] Filtre par date.
- [x] Filtre par BPM minimum et maximum.
- [x] Filtre par tonalité.
- [x] Filtre par accordage.
- [x] Filtre par genre.
- [x] Filtre par niveau.
- [x] Filtre favoris uniquement.
- [x] Tri par date récente.
- [x] Tri par date ancienne.
- [x] Tri par titre.
- [x] Tri par BPM.
- [x] Pagination avec recherche globale et filtres serveur.
- [x] Recherche insensible aux accents.
- [x] Recherche globale sur tous les morceaux publics.
- [x] Liste paginée des ajouts récents publics.

## Lecture audio

- [x] Lecture et pause.
- [x] Barre de progression.
- [x] Volume.
- [x] Vitesse de lecture.
- [x] Répétition du morceau.
- [x] File d'attente.
- [x] Lecture automatique du morceau suivant.
- [x] Suppression d'un élément de la file.
- [x] Arrêt lors de la suppression du morceau courant.
- [x] Gestion des erreurs de chargement.
- [x] Préchargement du morceau suivant (hors projets Studio).
- [x] Historique privé des écoutes, paginé et supprimable.
- [x] Comptage privé des écoutes par compte.
- [x] Mémorisation et reprise de la position d'écoute.

## Favoris

- [x] Ajouter un morceau aux favoris.
- [x] Retirer un morceau des favoris.
- [x] Unicité du couple utilisateur/morceau.
- [x] Liste des favoris.
- [x] Liste des identifiants favoris.
- [x] Choix de visibilité public/privé pour chaque favori.
- [x] Statistiques agrégées anonymisées (affichées à partir de cinq utilisateurs distincts).

## Playlists

- [x] Création de playlist.
- [x] Suppression de playlist.
- [x] Ajout d'un morceau.
- [x] Ajouter aux playlists les morceaux accessibles d'autres auteurs.
- [x] Retrait d'un morceau.
- [x] Lecture complète d'une playlist.
- [x] Nom limité à 60 caractères.
- [x] Playlists privées.
- [x] Playlist publique (visibilité réglable et affichage sur les profils).
- [x] Playlist collaborative (sur invitation ou ouverte publiquement ; ajout de pistes par les collaborateurs).
- [x] Bouton « Créer une playlist » avec modale (couverture, nom, description, type personnelle/collaborative, visibilité publique/privée).
- [x] Invitation d'amis et liste des participants des playlists collaboratives.
- [x] Playlists publiques (personnelles et collaboratives) dans Découvrir ; privées avec cadenas sur son propre profil.
- [ ] Réorganisation des pistes par glisser-déposer.
- [x] Suggestions automatiques pour compléter une playlist (pistes accessibles, genre et tonalité).

## Interface

- [x] Identité RetroSound Records.
- [x] Navigation principale.
- [x] Menu utilisateur.
- [x] Thème clair.
- [x] Thème sombre.
- [x] Interface responsive.
- [x] Notifications de succès et d'erreur.
- [x] Pages connexion, inscription, profil, bibliothèque, favoris, historique et playlists.
- [ ] États de chargement uniformes sur toutes les nouvelles pages.
- [ ] Navigation clavier complète.
- [ ] Contraste validé pour les thèmes.
- [ ] Textes alternatifs complets pour les images et visuels.

---

# M1 — Visibilité et partage

## Modèle des morceaux

- [x] Ajouter le champ `visibility` : `public`, `friends`, `private`.
- [x] Donner une valeur par défaut sécurisée : `private`.
- [ ] Ajouter le propriétaire au résultat public sans exposer les données sensibles.
- [ ] Ajouter une couverture miniature optionnelle.
- [ ] Ajouter une description courte.
- [ ] Ajouter des tags libres.
- [ ] Ajouter des tags émotionnels.
- [x] Empêcher un utilisateur d'utiliser une visibilité sans droit d'accès.
- [ ] Écrire les règles d'autorisation côté backend.

## Catalogue public

- [ ] Créer la page Découvrir.
- [ ] Lister les morceaux publics.
- [ ] Lister les morceaux récemment ajoutés.
- [/] Rechercher dans le catalogue public.
- [ ] Filtrer par genre.
- [ ] Filtrer par humeur.
- [ ] Filtrer par BPM.
- [ ] Filtrer par tonalité.
- [ ] Afficher le propriétaire du morceau.
- [ ] Prévoir une pagination serveur.
- [ ] Exécuter les tests d'accès public.

## Inventaire des permissions

- [ ] Le propriétaire peut lire, modifier et supprimer.
- [ ] Un utilisateur authentifié peut lire un morceau public.
- [ ] Un ami peut lire un morceau partagé avec ses amis.
- [ ] Un utilisateur privé ne peut pas lire un morceau privé.
- [ ] Une piste supprimée devient immédiatement inaccessible.
- [ ] Un partage révoqué devient immédiatement inaccessible.
- [ ] Toute modification d'autorisation est testée côté backend.

## Partage privé

- [ ] Créer une relation entre morceau privé et utilisateurs autorisés.
- [ ] Afficher la liste des personnes ayant accès.
- [ ] Ajouter une personne à un partage.
- [ ] Retirer une personne à un partage.
- [ ] Retirer tous les accès en une action.
- [ ] Empêcher le partage avec soi-même.
- [ ] Empêcher les doublons.
- [ ] Vérifier les droits avant chaque lecture audio.
- [ ] Ajouter un statut du partage : actif ou révoqué.
- [ ] Historiser les révocations.

---

# M2 — Réseau social

## Relations entre utilisateurs

- [x] Ajouter un modèle de relation.
- [x] Suivre directement un profil public.
- [x] Envoyer une demande pour suivre un profil privé.
- [x] Accepter ou refuser une demande depuis les notifications.
- [x] Annuler une demande envoyée ou se désabonner.
- [x] Bloquer un utilisateur.
- [x] Débloquer un utilisateur.
- [x] Empêcher les relations invalides ou en doublon.
- [x] Afficher les demandes reçues.
- [x] Afficher l'état de suivi (suivre, en attente, abonné).
- [x] Ajouter une recherche d'utilisateurs.
- [ ] Ajouter des suggestions d'utilisateurs.

## Profils sociaux

- [x] Créer une page de profil public côté API et frontend.
- [x] Afficher les morceaux accessibles dans le profil.
- [x] Afficher les playlists publiques.
- [x] Afficher les favoris explicitement publics.
- [ ] Afficher les capsules publiées.
- [x] Afficher les statistiques d'abonnés et d'abonnements.
- [x] Masquer le contenu d'un profil privé aux visiteurs non acceptés.
- [x] Rendre un profil bloqué introuvable et ne rien révéler.

## Activité des comptes suivis

- [x] Modèle d'événement social.
- [x] Événement à l'ajout d'un morceau.
- [ ] Événement à la création d'une capsule.
- [x] Événement à la création d'une playlist publique.
- [x] Événement à un nouveau favori public.
- [x] Filtrer l'activité par type.
- [x] Limiter l'activité aux abonnés autorisés.
- [x] Prévoir la pagination du fil.
- [x] Permettre de masquer un événement.

## Signalement et modération

- [ ] Signaler un morceau.
- [ ] Signaler un utilisateur.
- [ ] Signaler une capsule.
- [ ] Empêcher les signalements multiples.
- [ ] Ajouter un statut au signalement.
- [ ] Préparer une interface de modération minimale.

---

# M3 — Capsules sonores

## Modèle de capsule

- [ ] Relier une capsule à un morceau.
- [ ] Ajouter un titre.
- [ ] Ajouter une description limitée.
- [ ] Ajouter une humeur.
- [ ] Ajouter une saison ou une période.
- [ ] Ajouter une date approximative.
- [ ] Ajouter un lieu approximatif.
- [ ] Ajouter une visibilité.
- [ ] Empêcher la publication d'une capsule privée sur un morceau privé sans droit.
- [ ] Ajouter une date de création.

## Création

- [ ] Ajouter un bouton « Créer une capsule » sur chaque morceau.
- [ ] Permettre un récit textuel court.
- [ ] Permettre un récit vocal enregistré.
- [ ] Lire les mots clés émotionnels suggérés.
- [ ] Permettre une sélection sur une carte.
- [ ] Prévisualiser la capsule avant publication.
- [ ] Modifier une capsule.
- [ ] Supprimer une capsule.

## Découverte

- [ ] Afficher une liste de capsules.
- [ ] Filtrer par émotion.
- [ ] Filtrer par période.
- [ ] Filtrer par saison.
- [ ] Filtrer par lieu.
- [ ] Afficher une capsule sur une carte mondiale.
- [ ] Afficher les capsules sur une timeline.
- [ ] Afficher les capsules dans une constellation musicale.
- [ ] Permettre de suivre une capsule.

---

# M4 — Écoute sociale

## Réactions synchronisées

- [ ] Modèle de réaction liée à un morceau.
- [ ] Ajouter un horodatage précis.
- [ ] Ajouter une phrase courte.
- [ ] Ajouter un emoji ou réaction prédéfinie.
- [ ] Afficher les réactions pendant la lecture.
- [ ] Cliquer sur une réaction pour accéder à son instant.
- [ ] Modifier sa réaction.
- [ ] Supprimer sa réaction.
- [ ] Limiter les réactions selon la visibilité du morceau.
- [ ] Limiter la fréquence des réactions.

## Salles d'écoute

- [ ] Créer une salle temporaire.
- [ ] Rejoindre une salle avec un code ou lien.
- [ ] Quitter une salle.
- [ ] Désigner un hôte.
- [ ] Synchroniser la lecture.
- [ ] Synchroniser pause et reprise.
- [ ] Synchroniser les sauts dans le morceau.
- [ ] Afficher les participants.
- [ ] Afficher une limite de participants.
- [ ] Retirer un participant.
- [ ] Fermer une salle.
- [ ] Gérer les erreurs de déconnexion.

## Collaboration en salle

- [ ] Permettre un vote pour le prochain morceau.
- [ ] Calculer la piste gagnante.
- [ ] Permettre des notes synchronisées.
- [ ] Permettre des réactions vocales courtes.
- [ ] Afficher des animations de réaction limitées.
- [ ] Ajouter un mode privé pour les amis.

---

# M5 — Découverte originale

## Tags émotionnels

- [ ] Créer une taxonomie initiale d'humeurs.
- [ ] Permettre plusieurs tags par morceau.
- [ ] Associer une humeur à une capsule.
- [ ] Rechercher des morceaux par émotion.
- [ ] Proposer des tags depuis les métadonnées existantes.
- [ ] Permettre un vote communautaire sur les tags.
- [ ] Empêcher l'abus de tags.

## Compatibilité musicale

- [ ] Construire un profil des goûts pour chaque utilisateur.
- [ ] Calculer les favoris communs.
- [ ] Calculer la proximité des BPM.
- [ ] Calculer la proximité des tonalités.
- [ ] Calculer la proximité des genres.
- [ ] Calculer la proximité des humeurs.
- [ ] Afficher un pourcentage de compatibilité.
- [ ] Afficher les raisons explicites de la compatibilité.
- [ ] Permettre de masquer ou réinitialiser certaines préférences.

## Recommandation

- [ ] Recommander les morceaux les plus proches.
- [ ] Recommander des morceaux différents mais reliés.
- [ ] Recommander des morceaux récents.
- [ ] Éviter les morceaux déjà favoris.
- [ ] Éviter les morceaux déjà refusés.
- [ ] Permettre un classement « surprise ».
- [ ] Permettre un classement « pont musical ».
- [ ] Expliquer chaque recommandation.

## Exercice « Passe-moi ton disque »

- [ ] Proposer un morceau à un ami.
- [ ] Répondre avec un morceau lié.
- [ ] Définir le type de lien : humeur, BPM, tonalité ou genre.
- [ ] Créer une conversation musicale limitée à une chaîne.
- [ ] Transformer la chaîne en playlist collaborative.
- [ ] Publier la chaîne avec accord des participants.

## Chaînes musicales collaboratives

- [ ] Créer une chaîne à contrainte.
- [ ] Permettre une contrainte BPM croissant.
- [ ] Permettre une contrainte tonalité proche.
- [ ] Permettre une contrainte émotion.
- [ ] Permettre une contrainte décennie.
- [ ] Vérifier les contraintes à chaque ajout.
- [ ] Expliquer les morceaux refusés.
- [ ] Convertir la chaîne finale en playlist.

---

# M6 — Visualisation

## Carte des souvenirs

- [ ] Ajouter une carte interactive.
- [ ] Regrouper les capsules proches.
- [ ] Filtrer la carte par période.
- [ ] Filtrer la carte par émotion.
- [ ] Afficher les capsules publiques seulement.
- [ ] Rendre la sélection accessible au clavier.

## Timeline

- [ ] Afficher les capsules par année.
- [ ] Afficher les capsules par décennie.
- [ ] Afficher les favoris par période.
- [ ] Permettre un filtre utilisateur.

## Graphes

- [ ] Afficher les genres les plus populaires.
- [ ] Afficher les BPM d'écoute.
- [ ] Afficher l'évolution des goûts.
- [ ] Afficher les capsules reliées.
- [ ] Afficher les recommandations sous forme de constellation.
- [ ] Afficher les données locales à l'utilisateur.

## Visualisation vinyle

- [ ] Ajouter une pochette animée selon l'état audio.
- [ ] Afficher la pochette dans le lecteur.
- [ ] Préférer des illustrations CSS.
- [ ] Réduire les animations si l'utilisateur le demande.

---

# M7 — Qualité finale

## Notifications

- [ ] Notification de demande d'amitié.
- [ ] Notification d'acceptation.
- [ ] Notification de nouveau partage.
- [x] Notification lorsqu'un autre utilisateur ajoute une piste aux favoris.
- [x] Actualisation automatique des notifications et du compteur.
- [ ] Notification de réponse à une réaction.
- [ ] Notification d'une capsule commentée.
- [ ] Préférences de notifications.
- [ ] Marquer une notification comme lue.

## Sécurité

- [ ] Contrôler toutes les routes sensibles avec JWT.
- [ ] Vérifier la propriété des ressources.
- [ ] Vérifier les permissions de partage.
- [ ] Ajouter une protection contre les injections.
- [ ] Ajouter une validation stricte des champs.
- [ ] Limiter la fréquence des actions sensibles.
- [ ] Journaliser les actions d'administration.
- [ ] Vérifier les limites d'upload côté serveur.
- [ ] Vérifier les types MIME côté serveur.
- [ ] Prévoir la suppression complète des données utilisateur.

## Tests backend

- [x] Tests santé de l'API.
- [x] Tests utilisateurs.
- [x] Tests authentification.
- [ ] Tests visibilité publique.
- [ ] Tests visibilité amis.
- [ ] Tests visibilité privée.
- [ ] Tests demandes d'amitié.
- [ ] Tests partage privé.
- [ ] Tests révocation de partage.
- [ ] Tests capsules.
- [ ] Tests réactions temporelles.
- [ ] Tests salles d'écoute.
- [ ] Tests recommandations.
- [ ] Tests de modération.
- [ ] Tests d'upload invalide.
- [ ] Tests d'autorisation négatifs.

## Tests frontend

- [x] Tests des services d'authentification.
- [x] Tests des favoris.
- [x] Tests d'analyse audio.
- [x] Tests bibliothèque.
- [x] Tests backend de lecture, propriété et ajout de morceaux partagés.
- [x] Tests playlists.
- [x] Tests favoris.
- [ ] Tests profils publics.
- [ ] Tests demandes d'amitié.
- [ ] Tests gestion des permissions.
- [ ] Tests catalogue public.
- [ ] Tests création de capsule.
- [ ] Tests réactions synchronisées.
- [ ] Tests salles d'écoute.
- [ ] Tests carte et timeline.
- [ ] Tests de compatibilité responsive.

## Accessibilité

- [ ] Vérifier les contrastes.
- [ ] Ajouter les libellés aux champs restants.
- [ ] Vérifier la navigation au clavier.
- [ ] Vérifier l'ordre des focus.
- [ ] Fournir des alternatives aux interactions sonores.
- [ ] Respecter `prefers-reduced-motion`.
- [ ] Ajouter des libellés aux diagrammes.
- [ ] Vérifier les modales avec lecteur d'écran.
- [ ] Vérifier les pages au niveau des erreurs.

## Livraison

- [ ] Mettre à jour `README.md`.
- [x] Mettre à jour `API_CONTRACT.md` pour la bibliothèque partagée.
- [ ] Mettre à jour `REPORT.md`.
- [ ] Documenter les variables d'environnement.
- [ ] Documenter les commandes de démarrage.
- [ ] Documenter les identifiants de démonstration.
- [ ] Ajouter une procédure de migration MongoDB.
- [ ] Ajouter les scripts de test en une commande.
- [ ] Configurer une CI GitHub Actions.
- [ ] Ajouter le déploiement frontend.
- [ ] Ajouter le déploiement backend.
- [ ] Ajouter une surveillance minimale.
- [ ] Préparer une démonstration de 5 minutes.
- [ ] Préparer une démonstration de toutes les permissions.
- [ ] Préparer des données de démonstration.

---

# Découpage recommandé en Pull Requests

## PR-1 — Modèle de visibilité

- [ ] Ajouter `visibility` aux morceaux.
- [ ] Ajouter les tests de visibilité.
- [ ] Ajouter les règles d'autorisation backend.
- [ ] Ajouter le sélecteur public/amis/privé.
- [ ] Vérifier qu'une piste privée reste privée par défaut.

## PR-2 — Catalogue public

- [ ] Ajouter les routes publiques.
- [ ] Ajouter les morceaux récents.
- [ ] Ajouter la recherche globale.
- [ ] Ajouter les filtres publics.
- [ ] Ajouter la page Découvrir.
- [ ] Ajouter les tests frontend et backend.

## PR-3 — Relations sociales

- [ ] Ajouter demandes d'amitié.
- [ ] Ajouter acceptation/refus.
- [ ] Ajouter suppression d'amis.
- [ ] Ajouter profils publics.
- [ ] Ajouter les tests complets.

## PR-4 — Partage privé

- [ ] Ajouter les utilisateurs autorisés.
- [ ] Ajouter l'interface de partage.
- [ ] Ajouter la révocation.
- [ ] Sécuriser le streaming audio.
- [ ] Ajouter les tests négatifs.

## PR-5 — Capsules sonores

- [ ] Ajouter le modèle backend.
- [ ] Ajouter la création frontend.
- [ ] Ajouter émotion, période et lieu.
- [ ] Ajouter modification et suppression.
- [ ] Ajouter la vue timeline.
- [ ] Ajouter les tests.

## PR-6 — Réactions temporelles

- [ ] Ajouter les réactions avec horodatage.
- [ ] Afficher les réactions dans le lecteur.
- [ ] Permettre l'ajout, modification et suppression.
- [ ] Ajouter les tests.

## PR-7 — Salles d'écoute

- [ ] Implémenter WebSocket ou abstraction équivalente.
- [ ] Ajouter création/rejointe/quitte.
- [ ] Synchroniser la lecture.
- [ ] Ajouter les participants.
- [ ] Ajouter les tests techniques.

## PR-8 — Recommandation expliquée

- [ ] Construire le profil utilisateur.
- [ ] Ajouter compatibilité BPM/genre/tonalité.
- [ ] Ajouter les recommandations.
- [ ] Expliquer chaque score.
- [ ] Ajouter les tests unitaires.

## PR-9 — Finalisation

- [ ] Correction des bugs.
- [ ] Accessibilité.
- [ ] Responsive.
- [ ] Données de démonstration.
- [ ] Rapport final.
- [ ] Tests finaux.
- [ ] Soutenance.

---

# Répartition de travail suggérée

## Binôme A — Backend, sécurité et données

- [ ] Modèle de visibilité.
- [ ] Catalogue public.
- [ ] Relations d'amitié.
- [ ] Partages privés.
- [ ] Modèle de capsules.
- [ ] Réactions temporelles.
- [ ] Salles d'écoute.
- [ ] Profils publics.
- [ ] Notifications.
- [ ] Modération.
- [ ] Tests backend.

## Binôme B — Frontend, expérience et démonstration

- [ ] Page Découvrir.
- [ ] Interface amis.
- [ ] Interface partage.
- [ ] Profil public.
- [ ] Éditeur de capsule.
- [ ] Timeline et carte.
- [ ] Réactions dans le lecteur.
- [ ] Interface de salle.
- [ ] Recommandations.
- [ ] Responsive.
- [ ] Accessibilité.
- [ ] Tests frontend.

La répartition reste indicative : les décisions importantes, les tests de
sécurité et les revues de Pull Request doivent être réalisées par les deux
membres.

---

# Fonctionnalités techniques optionnelles

Ces fonctions peuvent être ajoutées après les jalons principaux si le temps le
permet.

- [ ] Récompenses « Découvreur », « Passeur » et « Archiviste ».
- [ ] Mini-enregistrement vocal.
- [ ] Boucles audio.
- [ ] Marqueurs personnalisés.
- [ ] Égaliseur.
- [ ] Normalisation du volume.
- [ ] Détection approximative du refrain.
- [ ] PWA installable.
- [ ] Mode hors ligne.
- [ ] Statistiques personnelles.
- [ ] Studio de mashup limité.
- [ ] Swagger/OpenAPI.
- [ ] Monitoring.
- [ ] Traduction français/anglais.

# Critères pour une démonstration finale réussie

- [ ] Une personne peut créer un compte.
- [ ] Elle importe un morceau.
- [ ] Elle le garde privé.
- [ ] Elle le partage avec un ami.
- [ ] Elle l'ajoute à une playlist.
- [ ] Elle transforme le morceau en capsule sonore.
- [ ] Elle ajoute une émotion, une période et un lieu.
- [ ] Un autre utilisateur peut lire la capsule selon les droits.
- [ ] Pendant la lecture, il ajoute une réaction à un instant précis.
- [ ] Il peut rejoindre une écoute synchronisée.
- [ ] L'application propose une découverte liée au morceau.
- [ ] Toutes les permissions bloquées sont testées.
