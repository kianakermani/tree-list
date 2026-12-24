export class TreeListError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ConfigurationError extends TreeListError {}
export class DuplicateIdError extends TreeListError {}
export class ItemNotFoundError extends TreeListError {}
export class InvalidOperationError extends TreeListError {}
export class InvalidParentError extends TreeListError {}
export class CircularReferenceError extends TreeListError {}
