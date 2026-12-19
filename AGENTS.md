# Aternos AFK Bot — Guide des agents

- **Périmètre :** garde Java comme édition par défaut. Bedrock est explicite ; `.ia` est facultatif. Pour travailler sur les éditions, la connexion Bedrock, le chat IA ou le déploiement VPS, lis la section correspondante de [context.md](context.md).
- **Configuration :** vérifie la cohérence entre le code, [`afk.sh`](afk.sh), [`.env.example`](.env.example) et le [README](README.md#configuration-et-usage) quand tu changes une option utilisateur. Les chemins dépendent de `AFK_HOME` ; garde la configuration et les données de chaque instance séparées.
- **Confidentialité :** utilise des valeurs fictives dans les tests, les exemples et les rapports. Garde `.env`, `data/`, clés API, jeton du panneau, codes Microsoft et conversations hors des commits et des journaux. La saisie des clés via `afk env` est masquée, mais le menu, `list` et `get` les affichent en clair : ne partage pas leur sortie.

## Vérification

1. Pour un bug, reproduis le symptôme au point d’entrée concerné : CLI, API du panneau ou chat en jeu. Réutilise les fixtures de [`test/bedrock.test.js`](test/bedrock.test.js) : `AFK_HOME` temporaire, serveur Bedrock local et fournisseurs IA simulés. Les tests ne doivent pas joindre de service externe.
2. Lance `npm test` avec Node.js 22 ou plus. Pour un test ciblé, utilise `node --test --test-name-pattern='motif' test/bedrock.test.js`. Les tests RakNet natifs sont ignorés hors Linux x86-64 : signale ces tests non exécutés. Il n’y a pas de build à générer. Sur Instabox, préfixe les commandes shell par `rtk`.
3. Vérifie `git diff --check` et relis le diff. Garde les messages de l’interface en français. Mets à jour le README si une commande, une option ou une étape de déploiement change.

## Publication

Commit et push uniquement sur demande. Avant un push, vérifie que le diff à publier ne contient ni secrets ni réglages de déploiement personnels. `afk update` doit rester compatible avec une mise à jour Git en avance rapide, sans écraser `.env` ni `data/`.
