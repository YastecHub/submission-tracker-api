import { created, ok } from '../shared/http/controller';
import { routeParam } from '../shared/http/param';
import { awardService } from '../modules/awards/application/awardService';

export const getAwards = ok((req) => awardService.forStudent(req.student!));
export const getClassmates = ok(() => awardService.classmates());
export const nominate = ok((req) => awardService.nominate(req.student!, routeParam(req.params.id), req.body?.nomineeId));
export const optOut = ok((req) => awardService.optOut(req.student!, routeParam(req.params.id), req.body?.optedOut === true));
export const setMyGender = ok((req) => awardService.setMyGender(req.student!, req.body?.gender));
export const voteForFinalist = ok((req) => awardService.vote(req.student!, routeParam(req.params.id), req.body?.finalistId));
export const suggestCategory = created((req) => awardService.suggest(req.student!, req.body?.text));

export const getAwardsAdmin = ok(() => awardService.forStaff());
export const openNominations = ok(() => awardService.openNominations());
export const changeTimes = ok((req) => awardService.changeTimes(req.body ?? {}));
export const addCategory = created((req) => awardService.addCategory(req.body ?? {}));
export const editCategory = ok((req) => awardService.editCategory(routeParam(req.params.id), req.body ?? {}));
export const getPeople = ok(() => awardService.peopleForStaff());
export const markPerson = ok((req) => awardService.markPerson(routeParam(req.params.id), req.body ?? {}));
export const setPhoto = ok((req) => awardService.setPhoto(routeParam(req.params.id), req.file));
export const removePhoto = ok((req) => awardService.removePhoto(routeParam(req.params.id)));
export const dismissSuggestion = ok((req) => awardService.dismissSuggestion(routeParam(req.params.id)));
export const hideNominee = ok((req) => awardService.hideNominee(routeParam(req.params.id), routeParam(req.params.nomineeId), req.body?.hidden === true));
export const setFinalists = ok((req) => awardService.setFinalists(routeParam(req.params.id), req.body?.nomineeIds));
export const approveFinalists = ok(() => awardService.approveFinalists());
export const revealOne = ok((req) => awardService.reveal(routeParam(req.params.id)));
export const revealAll = ok(() => awardService.reveal(null));
