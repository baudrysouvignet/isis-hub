// Package disk : écriture des fichiers de données du serveur, d'un seul coup.
package disk

import (
	"os"
	"path/filepath"
)

// WriteFile remplace path par data d'un seul coup : un fichier temporaire du même dossier (créé en
// 600, lisible du seul serveur), écrit et synchronisé sur le disque, puis renommé. Une coupure
// laisse l'ancien fichier ou le nouveau, jamais un mélange des deux.
func WriteFile(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(name, path)
	}
	if err != nil {
		os.Remove(name)
	}
	return err
}
