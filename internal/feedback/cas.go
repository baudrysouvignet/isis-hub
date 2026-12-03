package feedback

// Identification de l'administrateur par le CAS de l'université, sans mot de passe propre.
//
// Le serveur ISIS Hub ne voit jamais qui se connecte (le chiffrement se fait dans la page). Pour
// prouver son identité, la page de l'administrateur, déjà connectée au CAS, demande un ticket de
// service pour l'ENT (service enregistré auprès du CAS) sans le suivre, puis le transmet au
// serveur. Le serveur le fait valider DIRECTEMENT par auth.univ-jfc.fr (serviceValidate) : c'est
// l'université qui répond avec l'identifiant, impossible à falsifier par la page. Le ticket est à
// usage unique ; l'ENT ne le reçoit jamais.
//
// Seuls les identifiants listés dans ADMIN_USERS obtiennent une session ; les autres sont refusés
// sans que rien ne soit gardé.

import (
	"strings"
)

// IsAdminUser : identifiant listé dans ADMIN_USERS (aperçu de Stages et du simulateur avant leur ouverture).
func (s *Service) IsAdminUser(user string) bool { return s.isAdminUser(user) }

func (s *Service) isAdminUser(user string) bool {
	for _, u := range s.cfg.AdminUsers {
		if u != "" && strings.EqualFold(strings.TrimSpace(u), user) {
			return true
		}
	}
	return false
}

// AdminEnabled : au moins un identifiant administrateur est configuré.
func (s *Service) AdminEnabled() bool {
	for _, u := range s.cfg.AdminUsers {
		if strings.TrimSpace(u) != "" {
			return true
		}
	}
	return false
}
